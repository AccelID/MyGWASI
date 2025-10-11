"""
A FastAPI backend providing a full-text search engine for Reddit submissions.

This application downloads a dataset of Reddit posts from an external source,
builds a highly optimized in-memory search engine with pre-computed indexes,
and exposes a /search endpoint to query the data. The application is configured
via environment variables, includes rate limiting, and features an autonomous
background task to keep the data fresh.
"""

import asyncio
import bisect
import os
import pickle
import re
import sys
import time
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Set, Tuple

import httpx
import orjson
from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from pydantic_settings import BaseSettings, SettingsConfigDict
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

# --- Configuration Management ---


class Settings(BaseSettings):
    """
    Manages application settings using environment variables and a .env file.

    Attributes:
        CACHE_FILE (str): The filename for the cached search engine object.
        REFRESH_INTERVAL_MINUTES (int): How often to refresh the data in the background.
        CORS_ORIGINS (List[str]): A list of origins allowed to make cross-origin requests.
        RATE_LIMIT (str): The rate limit for API endpoints (e.g., "100/minute").
    """

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    CACHE_FILE: str = ".gwasi_engine.pkl"
    REFRESH_INTERVAL_MINUTES: int = 30
    CORS_ORIGINS: List[str] = ["*"]
    RATE_LIMIT: str = "100/minute"


settings = Settings()

# --- Rate Limiting & Constants ---
limiter = Limiter(key_func=get_remote_address, default_limits=[settings.RATE_LIMIT])
P = {
    "id": 0, "sub": 1, "auth": 2, "flair": 3, "title": 4,
    "ts": 5, "score": 6, "len": 7, "desc": 8,
}


# --- Search Engine ---


class SearchEngine:
    """
    An in-memory search engine with pre-computed indexes for high-performance
    querying and filtering of a collection of posts.

    This engine uses a hybrid approach for speed and accuracy:
    - Pre-computed, sorted lists for fast range lookups (O(log N)) on scores and dates.
    - A pre-computed hash map for instant lookups (O(1)) on authors.
    - A full-text map for accurate substring searches on general text terms.

    Attributes:
        all_posts (Dict[int, Tuple]): Maps a unique index to each post's data tuple.
        full_text_map (Dict[int, str]): Maps post index to its searchable text content.
        author_index (Dict[str, Set[int]]): Maps author names to sets of post indices.
        score_list (List[Tuple[int, int]]): A sorted list of (score, post_index) tuples.
        timestamp_list (List[Tuple[int, int]]): A sorted list of (timestamp, post_index) tuples.
    """

    def __init__(self, raw_entries: List[list]):
        """Initializes and builds all necessary search indexes."""
        print("-> Initializing SearchEngine instance...")
        init_start_time = time.monotonic()
        self.all_posts = {i: tuple(post) for i, post in enumerate(raw_entries)}
        self.all_indices = set(self.all_posts.keys())
        self._build_indexes()
        init_duration = time.monotonic() - init_start_time
        print(f"   ✓ SearchEngine initialized in {init_duration:.2f}s")

    def _build_indexes(self):
        """Constructs all indexes required for fast searching."""
        build_start_time = time.monotonic()
        print("   -> Building all search indexes...")

        self.full_text_map: Dict[int, str] = {}
        self.author_index: Dict[str, Set[int]] = {}
        score_list_unsorted: List[Tuple[int, int]] = []
        timestamp_list_unsorted: List[Tuple[int, int]] = []

        for i, post in self.all_posts.items():
            title, flair, author = (post[P["title"]], post[P["flair"]], post[P["auth"]])
            description = post[P["desc"]] if len(post) > P["desc"] else ""
            self.full_text_map[i] = f"{title} {flair} {author} {description}".lower()

            author_lower = author.lower()
            if author_lower not in self.author_index:
                self.author_index[author_lower] = set()
            self.author_index[author_lower].add(i)

            score_list_unsorted.append((post[P["score"]], i))
            timestamp_list_unsorted.append((post[P["ts"]], i))

        print("      -> Sorting score and timestamp indexes...")
        sort_start_time = time.monotonic()
        self.score_list = sorted(score_list_unsorted)
        self.timestamp_list = sorted(timestamp_list_unsorted)
        sort_duration = time.monotonic() - sort_start_time
        print(f"      ✓ Sorting complete in {sort_duration:.2f}s")

        build_duration = time.monotonic() - build_start_time
        print(f"   ✓ All indexes built in {build_duration:.2f}s")

    def search(self, query: str) -> List[Tuple]:
        """Executes a search query against the indexed posts."""
        self.tokens = re.findall(r'\(|\)|-|"[^"]+"|\S+', query)
        if not self.tokens:
            return []
        result_indices = self._parse_or()
        return [self.all_posts[i] for i in result_indices]

    def _parse_or(self) -> Set[int]:
        """Parses OR expressions (lowest precedence)."""
        left = self._parse_and()
        while self.tokens and self.tokens[0].upper() == "OR":
            self.tokens.pop(0)
            right = self._parse_and()
            left.update(right)
        return left

    def _parse_and(self) -> Set[int]:
        """Parses implicit AND expressions."""
        left = self._parse_not()
        while (
            self.tokens and self.tokens[0].upper() != "OR" and self.tokens[0] != ")"
        ):
            right = self._parse_not()
            left.intersection_update(right)
        return left

    def _parse_not(self) -> Set[int]:
        """Parses NOT expressions (prefix '-')."""
        if self.tokens and self.tokens[0] == "-":
            self.tokens.pop(0)
            term_to_negate = self._parse_primary()
            return self.all_indices - term_to_negate
        return self._parse_primary()

    def _parse_primary(self) -> Set[int]:
        """Parses parenthesized groups and individual terms (highest precedence)."""
        if not self.tokens:
            return set()
        if self.tokens[0] == "(":
            self.tokens.pop(0)
            result = self._parse_or()
            if not self.tokens or self.tokens[0] != ")":
                raise ValueError("Mismatched parentheses.")
            self.tokens.pop(0)
            return result
        return self._evaluate_term(self.tokens.pop(0))

    def _evaluate_term(self, term: str) -> Set[int]:
        """Evaluates a single term using the most efficient index available."""
        term_lower = term.lower()
        if ":" in term:
            key, value = term.split(":", 1)

            if key in ("u", "user"):
                return self.author_index.get(value.lower(), set()).copy()

            if key in ("r", "subreddit"):
                return {
                    i for i, p in self.all_posts.items() if p[P["sub"]].lower() == value.lower()
                }

            if key in ("t", "type"):
                if value.startswith("a"):
                    return {i for i, p in self.all_posts.items() if p[P["len"]] > 0}
                if value.startswith("s"):
                    return {i for i, p in self.all_posts.items() if p[P["len"]] < 0}
                return set()

            if key == "score":
                op_match = re.match(r"(<|>|<=|>=)?(\d+)-?(\d+)?", value)
                if op_match:
                    op, v1_str, v2_str = op_match.groups()
                    v1 = int(v1_str)
                    if v2_str:
                        v2 = int(v2_str)
                        start_idx = bisect.bisect_left(self.score_list, (v1, -1))
                        end_idx = bisect.bisect_right(self.score_list, (v2, float("inf")))
                        return {pid for _, pid in self.score_list[start_idx:end_idx]}
                    if op == ">":
                        idx = bisect.bisect_right(self.score_list, (v1, float("inf")))
                        return {pid for _, pid in self.score_list[idx:]}
                    if op == "<":
                        idx = bisect.bisect_left(self.score_list, (v1, -1))
                        return {pid for _, pid in self.score_list[:idx]}
                    start_idx = bisect.bisect_left(self.score_list, (v1, -1))
                    end_idx = bisect.bisect_right(self.score_list, (v1, float("inf")))
                    return {pid for _, pid in self.score_list[start_idx:end_idx]}

            if key == "date":
                unit_match = re.match(r"(\d+)([dhmy])", value)
                if unit_match:
                    num_str, unit = unit_match.groups()
                    num = int(num_str)
                    units = {"d": "days", "h": "hours", "m": "days", "y": "days"}
                    multipliers = {"m": 30, "y": 365}
                    delta = timedelta(**{units[unit]: num * multipliers.get(unit, 1)})
                    cutoff_ts = (datetime.now() - delta).timestamp()
                    start_idx = bisect.bisect_left(self.timestamp_list, (cutoff_ts, -1))
                    return {pid for _, pid in self.timestamp_list[start_idx:]}

        search_term = (
            term_lower[1:-1]
            if term_lower.startswith('"') and term_lower.endswith('"')
            else term_lower
        )
        return {
            i for i, full_text in self.full_text_map.items() if search_term in full_text
        }


# --- Data Loading Logic ---


async def download_and_build_engine() -> Optional[SearchEngine]:
    """
    Downloads, merges, and processes data to build a new SearchEngine.

    Provides detailed logging for each step, including download times and data
    sizes, before initializing the engine.

    Returns:
        A new SearchEngine instance, or None if an error occurred.
    """
    print("\n--- Starting Fresh Engine Build ---")
    total_start_time = time.monotonic()

    async with httpx.AsyncClient() as client:
        try:
            # Step 1: Download Delta File
            print("-> Fetching delta file for latest updates...")
            delta_start_time = time.monotonic()
            delta_resp = await client.get("https://gwasi.com/delta.json", timeout=30)
            delta_resp.raise_for_status()
            delta_duration = time.monotonic() - delta_start_time
            delta_size_kb = len(delta_resp.content) / 1024
            print(f"   ✓ Delta file downloaded ({delta_size_kb:.2f} KB) in {delta_duration:.2f}s")
            delta_data = orjson.loads(delta_resp.content)

            # Step 2: Download Base File
            base_id = delta_data["base"]
            base_url = f"https://gwasi.com/base_{base_id}.json"
            print(f"-> Fetching base file (version: {base_id})...")
            base_start_time = time.monotonic()
            base_resp = await client.get(base_url, timeout=120)
            base_resp.raise_for_status()
            base_duration = time.monotonic() - base_start_time
            base_size_mb = len(base_resp.content) / (1024 * 1024)
            print(f"   ✓ Base file downloaded ({base_size_mb:.2f} MB) in {base_duration:.2f}s")
            base_data = orjson.loads(base_resp.content)

            # Step 3: Merge Data
            print("-> Merging base and delta files...")
            merge_start_time = time.monotonic()
            base_entries = base_data.get("entries", [])
            delta_entries = delta_data.get("entries", [])
            removed_ids = set(delta_data.get("removed", []))
            final_entries = [p for p in base_entries if p[P["id"]] not in removed_ids]
            final_entries.extend(delta_entries)
            merge_duration = time.monotonic() - merge_start_time
            print(f"   ✓ Merge complete in {merge_duration:.2f}s.")
            print(
                f"     (Base: {len(base_entries)}, Removed: {len(removed_ids)}, "
                f"New: {len(delta_entries)}, Final: {len(final_entries)})"
            )

            # Step 4: Build Search Engine
            engine = SearchEngine(final_entries)
            total_duration = time.monotonic() - total_start_time
            print(f"\n--- SUCCESS: Fresh engine ready in {total_duration:.2f}s ---\n")
            return engine

        except Exception as e:
            print(f"\n--- FATAL ERROR during engine build: {e} ---\n")
            return None


async def get_engine(force_refresh: bool = False) -> Optional[SearchEngine]:
    """
    Retrieves the SearchEngine instance, utilizing a local cache.

    If a cached engine exists, it is loaded from disk. Otherwise, it triggers
    a fresh download and build, then updates the cache.

    Args:
        force_refresh: If True, ignores and overwrites any existing cache.

    Returns:
        The loaded or newly built SearchEngine instance, or None on failure.
    """
    cache_file = settings.CACHE_FILE
    if force_refresh and os.path.exists(cache_file):
        print("Force refresh requested. Deleting old cache file...")
        os.remove(cache_file)

    if os.path.exists(cache_file):
        print(f"Loading search engine from cache file: {cache_file}")
        try:
            with open(cache_file, "rb") as f:
                load_start_time = time.monotonic()
                engine = pickle.load(f)
                load_duration = time.monotonic() - load_start_time
                print(f" ✓ Engine loaded from cache in {load_duration:.2f}s.")
                return engine
        except Exception as e:
            print(f"   ✗ Cache file is corrupted or incompatible: {e}. Removing it.")
            os.remove(cache_file)

    engine = await download_and_build_engine()
    if engine:
        print(f"-> Saving new search engine to {cache_file} for future use...")
        save_start_time = time.monotonic()
        with open(cache_file, "wb") as f:
            pickle.dump(engine, f)
        save_duration = time.monotonic() - save_start_time
        print(f"   ✓ Engine saved to cache in {save_duration:.2f}s.")
    return engine


# --- FastAPI Application ---

app = FastAPI(title="MyGWASI API")
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class Post(BaseModel):
    """Pydantic model representing a single formatted search result."""
    url: str; date: str; score: int; author: str; title: str; flair: str
    snippet: Optional[str] = None
    length_min: Optional[int] = None


class SearchResponse(BaseModel):
    """Pydantic model for the search endpoint's response body."""
    posts: List[Post]; total_results: int


async def refresh_engine_periodically():
    """A background task that periodically rebuilds the search engine."""
    while True:
        await asyncio.sleep(settings.REFRESH_INTERVAL_MINUTES * 60)
        print(f"\n[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Starting scheduled refresh...")
        try:
            new_engine = await get_engine(force_refresh=True)
            if new_engine:
                app.state.engine = new_engine
                print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Scheduled refresh SUCCEEDED.")
            else:
                print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Scheduled refresh FAILED.")
        except Exception as e:
            print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Error during refresh: {e}")


@app.on_event("startup")
async def startup_event():
    """
    Application startup handler. Loads the engine and starts background tasks.
    """
    print("Server starting up...")
    engine = await get_engine(force_refresh=False)
    if engine:
        app.state.engine = engine
        print("Search engine loaded and ready.")
        print(f"Starting background refresh task. Interval: {settings.REFRESH_INTERVAL_MINUTES} minutes.")
        asyncio.create_task(refresh_engine_periodically())
    else:
        print("CRITICAL ERROR: Could not load or build search engine on startup. Exiting.")
        sys.exit(1)


@app.get("/search", response_model=SearchResponse)
@limiter.limit(settings.RATE_LIMIT)
async def search_posts(
    request: Request,
    q: str = Query(..., min_length=1),
    sort: str = Query("new", enum=["new", "top"]),
):
    """
    Performs a search for posts based on a query string.

    Args:
        request: The incoming request object (for rate limiting).
        q: The search query. Supports boolean logic and scoped searches.
        sort: The sorting order for results: 'new' (default) or 'top'.

    Returns:
        An object containing the list of matching posts and the total count.
    """
    engine: SearchEngine = app.state.engine
    if not engine:
        return {"posts": [], "total_results": 0}

    matching_posts = engine.search(q)

    if sort == "top":
        matching_posts.sort(key=lambda p: (p[P["score"]], p[P["ts"]]), reverse=True)
    else:
        matching_posts.sort(key=lambda p: p[P["ts"]], reverse=True)

    def get_query_text_terms(query: str) -> List[str]:
        """Extracts plain text search terms from a raw query string."""
        tokens = re.findall(r'\(|\)|-|"[^"]+"|\S+', query)
        return [
            t.lower().strip('"') for t in tokens
            if not (":" in t or t.startswith("-") or t in ["(", ")"] or t.upper() == "OR")
        ]

    def format_post_with_snippet(post_array: Tuple, text_terms: List[str]) -> Dict:
        """Formats a raw post tuple into a dictionary and generates a snippet."""
        title = post_array[P["title"]]
        description = post_array[P["desc"]] if len(post_array) > P["desc"] else ""
        snippet, title_lower = None, title.lower()
        length_val, length_min = post_array[P["len"]], None
        if length_val > 0: length_min = round(length_val / 10)

        if any(term not in title_lower for term in text_terms):
            desc_lower = description.lower()
            for term in text_terms:
                if term not in title_lower and term in desc_lower:
                    term_index = desc_lower.find(term)
                    start = max(0, term_index - 20)
                    end = min(len(description), term_index + len(term) + 60)
                    snippet_text = description[start:end]
                    if start > 0: snippet_text = "..." + snippet_text
                    if end < len(description): snippet_text += "..."
                    snippet = snippet_text
                    break
        
        return {
            "url": f"https://www.reddit.com/r/{post_array[P['sub']]}/comments/{post_array[P['id']]}/",
            "date": datetime.fromtimestamp(post_array[P["ts"]]).strftime("%Y-%m-%d"),
            "score": post_array[P["score"]],
            "author": post_array[P["auth"]],
            "title": title, "flair": post_array[P["flair"]],
            "snippet": snippet, "length_min": length_min,
        }

    query_terms = get_query_text_terms(q)
    formatted_posts = [format_post_with_snippet(p, query_terms) for p in matching_posts]

    return {"posts": formatted_posts, "total_results": len(formatted_posts)}
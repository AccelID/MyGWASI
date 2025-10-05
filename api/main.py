"""
A FastAPI backend providing a full-text search engine for Reddit submissions.

This application downloads a dataset of Reddit posts from an external source,
builds an in-memory search index, and exposes a /search endpoint to query
the data. The search engine supports boolean logic (AND, OR, NOT), scoped
queries (e.g., by user, subreddit, score), and date filtering. The application
caches the search engine object locally to speed up subsequent startups.
"""

import asyncio
import os
import pickle
import re
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Set, Tuple

import httpx
import orjson
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# --- Constants ---

# The local file used to cache the generated SearchEngine instance.
CACHE_FILE = ".gwasi_engine.pkl"

# A mapping of post attribute names to their tuple index for memory efficiency.
P = {
    "id": 0,
    "sub": 1,
    "auth": 2,
    "flair": 3,
    "title": 4,
    "ts": 5,
    "score": 6,
    "len": 7,
    "desc": 8,
}

REFRESH_INTERVAL_MINUTES = 30

# --- Search Engine ---


class SearchEngine:
    """
    An in-memory search engine for querying and filtering a collection of posts.

    The engine supports complex queries with boolean operators (AND, OR, NOT),
    parenthetical grouping, and specific field filters (e.g., user, subreddit,
    score, date).

    Attributes:
        all_posts (Dict[int, Tuple]): A dictionary mapping a unique index to
                                      each post's data tuple.
        all_indices (Set[int]): A set of all possible post indices.
        full_text_map (Dict[int, str]): A map from post index to a concatenated
                                       lowercase string of its text content for
                                       efficient full-text searching.
    """

    def __init__(self, raw_entries: List[list]):
        """
        Initializes the SearchEngine with a list of raw post entries.

        Args:
            raw_entries (List[list]): A list of lists, where each inner list
                                      represents a post's data.
        """
        self.all_posts = {i: tuple(post) for i, post in enumerate(raw_entries)}
        self.all_indices = set(self.all_posts.keys())
        self._build_fulltext_map()

    def _build_fulltext_map(self):
        """
        Constructs a mapping from post index to a searchable full-text string.

        The full-text string is a concatenation of the post's title, flair,
        author, and description, converted to lowercase.
        """
        self.full_text_map = {}
        for i, post in self.all_posts.items():
            title = post[P["title"]]
            flair = post[P["flair"]]
            author = post[P["auth"]]
            description = post[P["desc"]] if len(post) > P["desc"] else ""
            self.full_text_map[
                i
            ] = f"{title} {flair} {author} {description}".lower()

    def search(self, query: str) -> List[Tuple]:
        """
        Executes a search query against the indexed posts.

        Args:
            query (str): The search query string.

        Returns:
            List[Tuple]: A list of post tuples that match the query.
        """
        # Tokenize the query, preserving quoted phrases and operators.
        self.tokens = re.findall(r'\(|\)|-|"[^"]+"|\S+', query)
        if not self.tokens:
            return []
        result_indices = self._parse_or()
        return [self.all_posts[i] for i in result_indices]

    def _parse_or(self) -> Set[int]:
        """Parses OR expressions, which have the lowest precedence."""
        left = self._parse_and()
        while self.tokens and self.tokens[0].upper() == "OR":
            self.tokens.pop(0)  # Consume 'OR'
            right = self._parse_and()
            left.update(right)  # Union of results
        return left

    def _parse_and(self) -> Set[int]:
        """
        Parses AND expressions, which have higher precedence than OR.

        Implicit ANDs are handled by terms appearing sequentially without an
        OR operator.
        """
        left = self._parse_not()
        while (
            self.tokens
            and self.tokens[0].upper() != "OR"
            and self.tokens[0] != ")"
        ):
            right = self._parse_not()
            left.intersection_update(right)  # Intersection of results
        return left

    def _parse_not(self) -> Set[int]:
        """
        Parses NOT expressions (prefix '-'), which negate a term.
        """
        if self.tokens and self.tokens[0] == "-":
            self.tokens.pop(0)  # Consume '-'
            term_to_negate = self._parse_primary()
            return self.all_indices - term_to_negate
        return self._parse_primary()

    def _parse_primary(self) -> Set[int]:
        """
        Parses the highest-precedence expressions: parenthesized groups and terms.

        Raises:
            ValueError: If parentheses are mismatched.

        Returns:
            Set[int]: A set of indices matching the parsed expression.
        """
        if not self.tokens:
            return set()

        if self.tokens[0] == "(":
            self.tokens.pop(0)  # Consume '('
            result = self._parse_or()
            if not self.tokens or self.tokens[0] != ")":
                raise ValueError("Mismatched parentheses.")
            self.tokens.pop(0)  # Consume ')'
            return result

        # If not a parenthesis, it must be a term to evaluate.
        return self._evaluate_term(self.tokens.pop(0))

    def _evaluate_term(self, term: str) -> Set[int]:
        """
        Evaluates a single search term and returns matching post indices.

        The term can be a simple keyword or a scoped query (e.g., 'user:name').

        Args:
            term (str): The search term to evaluate.

        Returns:
            Set[int]: A set of indices for posts that match the term.
        """
        term_lower = term.lower()
        if ":" in term:
            key, value = term.split(":", 1)
            # --- Field-specific searches ---
            if key in ("u", "user"):
                return {
                    i
                    for i, p in self.all_posts.items()
                    if p[P["auth"]].lower() == value.lower()
                }
            if key in ("r", "subreddit"):
                return {
                    i
                    for i, p in self.all_posts.items()
                    if p[P["sub"]].lower() == value.lower()
                }
            if key in ("t", "type"):
                if value.startswith("a"):  # "ask" or "article" type
                    return {i for i, p in self.all_posts.items() if p[P["len"]] > 0}
                if value.startswith("s"):  # "submission" type
                    return {i for i, p in self.all_posts.items() if p[P["len"]] < 0}
                return set()
            if key == "score":
                op_match = re.match(r"(<|>|<=|>=)?(\d+)-?(\d+)?", value)
                if op_match:
                    op, v1_str, v2_str = op_match.groups()
                    v1 = int(v1_str)
                    if v2_str:
                        return {
                            i
                            for i, p in self.all_posts.items()
                            if v1 <= p[P["score"]] <= int(v2_str)
                        }
                    if op == ">":
                        return {i for i, p in self.all_posts.items() if p[P["score"]] > v1}
                    if op == "<":
                        return {i for i, p in self.all_posts.items() if p[P["score"]] < v1}
                    return {i for i, p in self.all_posts.items() if p[P["score"]] == v1}
            if key == "date":
                unit_match = re.match(r"(\d+)([dhmy])", value)
                if unit_match:
                    num_str, unit = unit_match.groups()
                    num = int(num_str)
                    units_map = {
                        "d": "days",
                        "h": "hours",
                        "m": "days",
                        "y": "days",
                    }
                    multipliers = {"m": 30, "y": 365}
                    delta = timedelta(
                        **{units_map[unit]: num * multipliers.get(unit, 1)}
                    )
                    cutoff_ts = (datetime.now() - delta).timestamp()
                    return {i for i, p in self.all_posts.items() if p[P["ts"]] >= cutoff_ts}

        # --- Full-text search ---
        search_term = (
            term_lower[1:-1]
            if term_lower.startswith('"') and term_lower.endswith('"')
            else term_lower
        )
        return {
            i
            for i, full_text in self.full_text_map.items()
            if search_term in full_text
        }


# --- Data Loading Logic ---


async def download_and_build_engine() -> Optional[SearchEngine]:
    """
    Downloads post data, processes it, and builds a new SearchEngine.

    It fetches a base dataset and a delta file containing recent updates
    and removals, merges them, and initializes the engine.

    Returns:
        Optional[SearchEngine]: A new SearchEngine instance, or None if
                                an error occurred during download or processing.
    """
    async with httpx.AsyncClient() as client:
        try:
            delta_resp = await client.get("https://gwasi.com/delta.json", timeout=30)
            delta_resp.raise_for_status()
            delta_data = orjson.loads(delta_resp.content)

            base_id = delta_data["base"]
            base_url = f"https://gwasi.com/base_{base_id}.json"
            base_resp = await client.get(base_url, timeout=120)
            base_resp.raise_for_status()
            base_data = orjson.loads(base_resp.content)

            base_entries = base_data.get("entries", [])
            delta_entries = delta_data.get("entries", [])
            removed_ids = set(delta_data.get("removed", []))

            # Filter out removed posts from the base data
            final_entries = [
                p for p in base_entries if p[P["id"]] not in removed_ids
            ]
            final_entries.extend(delta_entries)

            return SearchEngine(final_entries)
        except Exception:
            return None


async def get_engine(force_refresh: bool = False) -> Optional[SearchEngine]:
    """
    Retrieves the SearchEngine instance, utilizing a local cache.

    If a cached engine exists and `force_refresh` is False, it loads from
    disk. Otherwise, it triggers a fresh download and build, and then updates
    the cache.

    Args:
        force_refresh (bool): If True, forces a re-download of the data,
                              ignoring any existing cache.

    Returns:
        Optional[SearchEngine]: The loaded or newly built SearchEngine instance,
                                or None on failure.
    """
    if force_refresh and os.path.exists(CACHE_FILE):
        os.remove(CACHE_FILE)

    if os.path.exists(CACHE_FILE):
        try:
            with open(CACHE_FILE, "rb") as f:
                return pickle.load(f)
        except Exception:
            # If loading fails, remove the corrupt cache file
            os.remove(CACHE_FILE)

    engine = await download_and_build_engine()
    if engine:
        with open(CACHE_FILE, "wb") as f:
            pickle.dump(engine, f)
    return engine


# --- FastAPI Application ---

app = FastAPI()
app.state.engine = None

# Configure CORS to allow frontend development servers to access the API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class Post(BaseModel):
    """Pydantic model representing a single formatted search result."""

    url: str
    date: str
    score: int
    author: str
    title: str
    flair: str
    snippet: Optional[str] = None


class SearchResponse(BaseModel):
    """Pydantic model for the search endpoint's response body."""

    posts: List[Post]
    total_results: int

async def refresh_engine_periodically():
    """A background task that periodically downloads and rebuilds the search engine."""
    while True:
        await asyncio.sleep(REFRESH_INTERVAL_MINUTES * 60)
        print(f"[{datetime.now()}] Starting scheduled refresh of the search engine...")
        try:
            new_engine = await get_engine(force_refresh=True)
            if new_engine:
                app.state.engine = new_engine
                print(f"[{datetime.now()}] Scheduled refresh complete. Engine has been updated.")
            else:
                print(f"[{datetime.now()}] Scheduled refresh failed. Will retry in {REFRESH_INTERVAL_MINUTES} minutes.")
        except Exception as e:
            print(f"[{datetime.now()}] An error occurred during scheduled refresh: {e}")

@app.on_event("startup")
async def startup_event():
    """
    Application startup event handler.

    Loads the search engine into the application state upon startup.
    """
    app.state.engine = await get_engine(force_refresh=False)
    if app.state.engine:
        print("Search engine loaded successfully.")
        print(f"Starting background refresh task. Will refresh every {REFRESH_INTERVAL_MINUTES} minutes.")
        asyncio.create_task(refresh_engine_periodically())
    else:
        print("CRITICAL ERROR: Could not load search engine.")


@app.get("/search", response_model=SearchResponse)
async def search_posts(
    q: str = Query(..., min_length=1),
    sort: str = Query("new", enum=["new", "top"]),
):
    """
    Performs a search for posts based on a query string.

    Args:
        q (str): The search query. Supports boolean operators, quoted phrases,
                 and scoped searches like 'user:name' or 'score:>100'.
        sort (str): The sorting order for results. Can be 'new' (default) or
                    'top' (by score).

    Returns:
        SearchResponse: An object containing the list of matching posts and
                        the total result count.
    """
    engine = app.state.engine
    if not engine:
        return {"posts": [], "total_results": 0}

    matching_posts = engine.search(q)

    # Sort results based on the 'sort' parameter
    if sort == "top":
        matching_posts.sort(key=lambda p: (p[P["score"]], p[P["ts"]]), reverse=True)
    else:
        matching_posts.sort(key=lambda p: p[P["ts"]], reverse=True)

    def get_query_text_terms(query: str) -> List[str]:
        """Extracts plain text search terms from a raw query string."""
        tokens = re.findall(r'\(|\)|-|"[^"]+"|\S+', query)
        text_terms = [
            t.lower().strip('"')
            for t in tokens
            if not (":" in t or t.startswith("-") or t in ["(", ")"] or t.upper() == "OR")
        ]
        return text_terms

    def format_post_with_snippet(post_array: Tuple, text_terms: List[str]) -> Dict:
        """
        Formats a raw post tuple into a dictionary and generates a text snippet.

        A snippet is generated from the post's description if a search term
        is found in the description but not in the title, highlighting its
        context.

        Args:
            post_array (Tuple): The raw post data tuple.
            text_terms (List[str]): A list of lowercased text terms from the
                                    search query.

        Returns:
            Dict: A formatted dictionary representing the post.
        """
        title = post_array[P["title"]]
        description = (
            post_array[P["desc"]] if len(post_array) > P["desc"] else ""
        )
        snippet = None
        title_lower = title.lower()

        # Generate a snippet only if at least one search term is missing from the title.
        is_any_term_missing_from_title = any(
            term not in title_lower for term in text_terms
        )

        if text_terms and is_any_term_missing_from_title:
            desc_lower = description.lower()
            # Find the first term that is in the description but not the title.
            for term in text_terms:
                if term not in title_lower and term in desc_lower:
                    term_index = desc_lower.find(term)
                    start = max(0, term_index - 20)
                    end = min(len(description), term_index + len(term) + 60)
                    
                    snippet_text = description[start:end]
                    if start > 0:
                        snippet_text = "..." + snippet_text
                    if end < len(description):
                        snippet_text += "..."
                    snippet = snippet_text
                    break  # Use the first relevant snippet found

        return {
            "url": f"https://www.reddit.com/r/{post_array[P['sub']]}/comments/{post_array[P['id']]}/",
            "date": datetime.fromtimestamp(post_array[P["ts"]]).strftime("%Y-%m-%d"),
            "score": post_array[P["score"]],
            "author": post_array[P["auth"]],
            "title": title,
            "flair": post_array[P["flair"]],
            "snippet": snippet,
        }

    query_terms = get_query_text_terms(q)
    formatted_posts = [
        format_post_with_snippet(p, query_terms) for p in matching_posts
    ]

    return {"posts": formatted_posts, "total_results": len(formatted_posts)}
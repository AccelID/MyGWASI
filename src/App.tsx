/**
 * @file The main entry point and primary UI component for the MyGWASI application.
 *
 * This file defines the entire user interface and orchestrates the application's state
 * management, API interactions, and user-input handling. It integrates features
 * like debounced live search, URL-based state, infinite scrolling, skeleton loading,
 * and multiple keyboard shortcuts for a rich user experience.
 */

import { AnimatePresence, motion } from "framer-motion";
import React, { useCallback, useEffect, useRef, useState } from "react";
import InfiniteScroll from "react-infinite-scroll-component";
import { useSearchParams } from "react-router-dom";

import GridViewIcon from "@mui/icons-material/GridView";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";
import SearchIcon from "@mui/icons-material/Search";
import SettingsIcon from "@mui/icons-material/Settings";
import SwapVertIcon from "@mui/icons-material/SwapVert";
import ViewListIcon from "@mui/icons-material/ViewList";
import {
  AppBar,
  Box,
  Button,
  Fab,
  Fade,
  IconButton,
  InputAdornment,
  Modal,
  Skeleton,
  TextField,
  Toolbar,
  Typography,
} from "@mui/material";

// --- Constants ---

/** The number of results to load per page in the infinite scroll component. */
const RESULTS_PER_PAGE = 52;
/** The localStorage key for storing the user's preferred layout (grid/list). */
const LOCAL_STORAGE_KEY_LAYOUT = "mygwasi_layout";
/** The localStorage key for the user's persistent filter/mute string. */
const LOCAL_STORAGE_KEY_PERSISTENT_FILTER = "mygwasi_persistentFilter";
/** The base URL for the backend API, sourced from environment variables. */
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

// --- Type Definitions ---

/** Defines the structure of a single Post object returned from the API. */
interface Post {
  url: string;
  date: string;
  score: number;
  author: string;
  title: string;
  flair: string;
  snippet?: string;
  length_min?: number;
}

/** Defines the structure of the API's response to a search query. */
interface ApiResponse {
  posts: Post[];
  total_results: number;
}

// --- API & Helper Functions ---

/**
 * Fetches search results from the backend API.
 * @param query The search string to send to the API.
 * @param sort The desired sort order ('new' or 'top').
 * @returns A promise resolving to an ApiResponse object.
 * @throws An error if the network response is not successful.
 */
const fetchAllResults = async (
  query: string,
  sort: "new" | "top"
): Promise<ApiResponse> => {
  if (!query) return { posts: [], total_results: 0 };
  const response = await fetch(
    `${API_BASE_URL}/search?q=${encodeURIComponent(query)}&sort=${sort}`
  );
  if (!response.ok) {
    throw new Error("Network response was not ok");
  }
  return response.json();
};

/**
 * Extracts plain text search terms from a raw query string for highlighting.
 * @param query The raw user input query string.
 * @returns An array of strings to be highlighted.
 */
const getQueryTextTerms = (query: string): string[] => {
  const tokens = query.match(/"[^"]+"|\S+/g) || [];
  return tokens
    .filter(
      (token) =>
        !token.includes(":") &&
        !token.startsWith("-") &&
        !["(", ")", "or"].includes(token.toLowerCase())
    )
    .map((token) => token.replace(/"/g, ""));
};

// --- UI Components ---

/** A React component that safely highlights specified terms within a text string. */
const Highlight = ({ text, terms }: { text: string; terms: string[] }) => {
  if (!terms.length || !text) return <>{text}</>;
  const regex = new RegExp(
    `(${terms
      .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")})`,
    "gi"
  );
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, index) =>
        terms.some((term) => part.toLowerCase() === term.toLowerCase()) ? (
          <strong key={index}>{part}</strong>
        ) : (
          part
        )
      )}
    </>
  );
};

/** A reusable SVG-based component that renders a keyboard key. */
const KbdKey = ({ children, width = 22 }: { children: React.ReactNode; width?: number }) => (
  <svg width={width} height={22} viewBox={`0 0 ${width} 22`} fill="none" xmlns="http://www.w3.org/2000/svg">
    <rect x="0.5" y="0.5" width={width - 1} height="21" rx="4.5" fill="#4A5568" />
    <rect x="0.5" y="0.5" width={width - 1} height="21" rx="4.5" stroke="#6B7280" />
    <text x={width / 2} y="11" textAnchor="middle" dominantBaseline="middle" fill="#CBD5E0" fontSize="11" fontFamily="Inter, sans-serif" fontWeight="500">
      {children}
    </text>
  </svg>
);

/** A custom placeholder component with SVG keys for the search bar. */
const CustomPlaceholder = () => (
  <div className="absolute top-0 left-0 h-full flex items-center pl-4 pointer-events-none z-10">
    <div className="flex items-center gap-1 text-gray-500 text-sm">
      <KbdKey width={32}>Alt</KbdKey><span>+</span><KbdKey width={40}>Enter</KbdKey><span className="ml-1 mr-3">Focus</span>
      <KbdKey width={32}>Alt</KbdKey><span>+</span><KbdKey>S</KbdKey><span className="ml-1 mr-3">Sort</span>
      <KbdKey width={32}>Alt</KbdKey><span>+</span><KbdKey>L</KbdKey><span className="ml-1 mr-3">Layout</span>
      <KbdKey width={32}>Alt</KbdKey><span>+</span><KbdKey>F</KbdKey><span className="ml-1">Filter</span>
    </div>
  </div>
);

/** A loading indicator with three animated jumping dots. */
const JumpingDotsLoader = () => {
  const containerVariants = { animate: { transition: { staggerChildren: 0.1 } } };
  const dotVariants = { initial: { y: 0 }, animate: { y: -10 } };
  const dotTransition = { duration: 0.4, repeat: Infinity, repeatType: "reverse", ease: "easeInOut" } as const;
  return (
    <Box className="flex justify-center items-center p-10" aria-label="Loading content">
      <motion.div className="flex gap-2" variants={containerVariants} initial="initial" animate="animate">
        <motion.div className="w-2 h-2 bg-gray-400 rounded-full" variants={dotVariants} transition={dotTransition} />
        <motion.div className="w-2 h-2 bg-gray-400 rounded-full" variants={dotVariants} transition={dotTransition} />
        <motion.div className="w-2 h-2 bg-gray-400 rounded-full" variants={dotVariants} transition={dotTransition} />
      </motion.div>
    </Box>
  );
};

/** The application's custom SVG logo component. */
const MyGwasiLogo = () => (
  <svg width="120" height="32" viewBox="0 0 120 32" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="logoGradient" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stopColor="#A779E9" /><stop offset="100%" stopColor="#5E60F2" /></linearGradient></defs>
    <text y="22" fill="#A0AEC0"><tspan x="0" fontFamily="Dancing Script, cursive" fontSize="24" fontWeight="700">My</tspan><tspan x="32.5" fontFamily="Inter, sans-serif" fontSize="22" fontWeight="700" fill="url(#logoGradient)">GWA</tspan><tspan x="87.5" fontFamily="Inter, sans-serif" fontSize="22" fontWeight="400">SI</tspan></text>
    <path d="M35 28C49.8071 28 62.1929 28 77 28" stroke="url(#logoGradient)" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/** A skeleton placeholder for the PostCard component. */
const PostCardSkeleton = () => (
  <Box className="bg-gray-800 p-4 rounded-lg border border-gray-700">
    <Skeleton variant="text" width="60%" sx={{ bgcolor: "grey.700" }} />
    <Skeleton variant="text" width="90%" sx={{ bgcolor: "grey.700", mt: 1 }} />
  </Box>
);

/** A compact, row-based component for displaying a Post in list view. */
const PostRow = ({ post, onAuthorClick, highlightTerms }: { post: Post; onAuthorClick: (author: string) => void; highlightTerms: string[]; }) => {
  const handleAuthorClick = (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); onAuthorClick(post.author); };
  return (
    <motion.div layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <a href={post.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-4 p-2 rounded-lg hover:bg-gray-800 transition-colors duration-200">
        <div className="flex-grow">
          <p className="text-sm text-gray-400">{post.date} • Score: {post.score} • by{" "}<button onClick={handleAuthorClick} className="underline hover:text-blue-400 transition-colors">{post.author}</button></p>
          <h3 className="text-md text-gray-100 mt-1"><Highlight text={post.title} terms={highlightTerms} />{post.snippet && <span className="text-gray-500 italic ml-2"><Highlight text={post.snippet} terms={highlightTerms} /></span>}</h3>
        </div>
        <div className="flex-shrink-0 flex items-center gap-2">
          {post.length_min && <div className="bg-blue-800 text-blue-100 text-xs font-bold px-2 py-1 rounded-full">{post.length_min}m</div>}
          {post.flair && <div className="bg-green-800 text-green-100 text-xs font-bold px-2 py-1 rounded-full">{post.flair}</div>}
        </div>
      </a>
    </motion.div>
  );
};

/** A skeleton placeholder for the PostRow component. */
const PostRowSkeleton = () => (
  <Box className="flex items-center gap-4 p-2">
    <div className="flex-grow"><Skeleton variant="text" width="50%" sx={{ bgcolor: "grey.700" }} /><Skeleton variant="text" width="80%" sx={{ bgcolor: "grey.700" }} /></div>
    <Skeleton variant="rounded" width={80} height={24} sx={{ bgcolor: "grey.700" }} />
  </Box>
);

/** A card component that displays a single search result in grid view. */
const PostCard = ({ post, onAuthorClick, highlightTerms }: { post: Post; onAuthorClick: (author: string) => void; highlightTerms: string[]; }) => {
  const handleAuthorClick = (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); onAuthorClick(post.author); };
  return (
    <motion.div layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ duration: 0.3 }} className="bg-gray-800 p-4 rounded-lg border border-gray-700 hover:border-blue-500 transition-colors duration-200 relative">
      <a href={post.url} target="_blank" rel="noopener noreferrer" className="block">
        <div className="absolute top-3 right-3 flex flex-col items-end gap-1">{post.flair && <div className="bg-green-800 text-green-100 text-xs font-bold px-2 py-1 rounded-full">{post.flair}</div>}{post.length_min && <div className="bg-blue-800 text-blue-100 text-xs font-bold px-2 py-1 rounded-full">{post.length_min}m</div>}</div>
        <p className="text-sm text-gray-400">{post.date} • Score: {post.score} • by{" "}<button onClick={handleAuthorClick} className="underline hover:text-blue-400 transition-colors">{post.author}</button></p>
        <h3 className="text-lg text-gray-100 mt-1 pr-12"><Highlight text={post.title} terms={highlightTerms} />{post.snippet && <span className="text-gray-500 italic ml-2"><Highlight text={post.snippet} terms={highlightTerms} /></span>}</h3>
      </a>
    </motion.div>
  );
};

/** A modal component for setting and saving persistent search filters. */
const SettingsModal = ({ open, onClose, persistentFilter, setPersistentFilter, }: { open: boolean; onClose: () => void; persistentFilter: string; setPersistentFilter: (filter: string) => void; }) => {
  const [localFilter, setLocalFilter] = useState(persistentFilter);
  const handleSave = () => { setPersistentFilter(localFilter); onClose(); };
  const handleKeyDownInModal = (event: React.KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); handleSave(); } };
  return (
    <Modal open={open} onClose={onClose} aria-labelledby="settings-modal-title">
      <Box sx={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: 400, bgcolor: "#1F2937", border: "2px solid #000", boxShadow: 24, p: 4, borderRadius: "16px", }}>
        <Typography id="settings-modal-title" variant="h6" component="h2" sx={{ color: "white" }}>Persistent Filters</Typography>
        <Typography sx={{ mt: 2, color: "rgb(156 163 175)" }}>Enter a query fragment to apply to every search.</Typography>
        <TextField fullWidth variant="outlined" placeholder="e.g., -[UnwantedTag] -u:BlockedAuthor" value={localFilter} onChange={(e) => setLocalFilter(e.target.value)} onKeyDown={handleKeyDownInModal} sx={{ mt: 2, "& .MuiOutlinedInput-root": { bgcolor: "#374151", color: "white" } }} autoFocus />
        <Box sx={{ mt: 3, display: "flex", justifyContent: "flex-end", gap: 1 }}><Button onClick={onClose} sx={{ color: "white" }}>Cancel</Button><Button onClick={handleSave} variant="contained">Save</Button></Box>
      </Box>
    </Modal>
  );
};

/**
 * The main application component.
 */
function App() {
  // --- State Management ---
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q") || "";
  const sort = searchParams.get("sort") === "top" ? "top" : "new";
  const [layout, setLayout] = useState<"grid" | "list">(() => (localStorage.getItem(LOCAL_STORAGE_KEY_LAYOUT) as "grid" | "list") || "grid");
  const [allResults, setAllResults] = useState<Post[]>([]);
  const [displayedResults, setDisplayedResults] = useState<Post[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showScrollToTop, setShowScrollToTop] = useState(false);
  const [isSearchBarFocused, setIsSearchBarFocused] = useState(false);
  const [highlightTerms, setHighlightTerms] = useState<string[]>([]);
  const [inputValue, setInputValue] = useState(query);
  const [persistentFilter, setPersistentFilter] = useState(() => localStorage.getItem(LOCAL_STORAGE_KEY_PERSISTENT_FILTER) || "");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mainScrollRef = useRef<HTMLElement>(null);
  const isInitialMount = useRef(true);

  // --- Side Effects ---
  useEffect(() => setInputValue(query), [query]);
  useEffect(() => localStorage.setItem(LOCAL_STORAGE_KEY_LAYOUT, layout), [layout]);
  const handleScrollTop = useCallback(() => mainScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" }), []);

  /** Effect hook for global keyboard shortcuts and scroll events. */
  useEffect(() => {
    const mainEl = mainScrollRef.current;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.key === "Enter") { event.preventDefault(); searchInputRef.current?.focus(); }
      if (event.altKey && event.key.toLowerCase() === "s") { event.preventDefault(); setSearchParams({ q: query, sort: sort === "new" ? "top" : "new" }, { replace: true }); }
      if (event.altKey && event.key.toLowerCase() === "l") { event.preventDefault(); setLayout((l) => (l === "grid" ? "list" : "grid")); }
      if (event.altKey && event.key.toLowerCase() === "p") { event.preventDefault(); setIsSettingsOpen(true); }
    };
    const handleScroll = () => { if (mainEl) setShowScrollToTop(mainEl.scrollTop > 800); };
    window.addEventListener("keydown", handleKeyDown);
    mainEl?.addEventListener("scroll", handleScroll);
    return () => { window.removeEventListener("keydown", handleKeyDown); mainEl?.removeEventListener("scroll", handleScroll); };
  }, [query, sort, setSearchParams, handleScrollTop]);

  /** Memoized callback to perform a search. */
  const handleSearch = useCallback(async (q: string, s: "new" | "top") => {
    if (!q) { setAllResults([]); setDisplayedResults([]); setHighlightTerms([]); return; }
    const finalQuery = `${q} ${persistentFilter}`.trim();
    setHighlightTerms(getQueryTextTerms(q));
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAllResults(finalQuery, s);
      setAllResults(data.posts);
      setDisplayedResults(data.posts.slice(0, RESULTS_PER_PAGE));
    } catch (err) {
      setError("Failed to fetch results. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [persistentFilter]);

  /** Effect hook to save persistent filters and re-run searches. */
  useEffect(() => {
    localStorage.setItem(LOCAL_STORAGE_KEY_PERSISTENT_FILTER, persistentFilter);
    if (query) handleSearch(query, sort);
  }, [persistentFilter, query, sort, handleSearch]);

  /** Effect hook for debounced live search. */
  useEffect(() => {
    if (isInitialMount.current) { isInitialMount.current = false; return; }
    const handler = setTimeout(() => { if (inputValue !== query) setSearchParams({ q: inputValue, sort }, { replace: true }); }, 100);
    return () => clearTimeout(handler);
  }, [inputValue, sort, query, setSearchParams]);

  // --- Event Handlers ---
  const handleLoadMore = () => {
    const currentLength = displayedResults.length;
    const nextResults = allResults.slice(currentLength, currentLength + RESULTS_PER_PAGE);
    setTimeout(() => setDisplayedResults((prev) => [...prev, ...nextResults]), 500);
  };
  const onSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (inputValue !== query) setSearchParams({ q: inputValue.trim(), sort });
    searchInputRef.current?.blur();
  };
  const handleAuthorClick = (author: string) => {
    const authorTerm = `u:${author}`;
    const newQuery = `${inputValue.trim()} ${authorTerm}`.trim();
    setInputValue(newQuery);
  };

  const hasMoreToLoad = displayedResults.length < allResults.length;
  const isInitialLoad = loading && displayedResults.length === 0;

  // --- Render ---
  return (
    <div className="bg-gray-900 text-white h-screen flex flex-col">
      <AppBar position="sticky" sx={{ bgcolor: "rgba(17, 24, 39, 0.8)", backdropFilter: "blur(8px)" }}>
        <Toolbar className="flex flex-wrap gap-4 p-2 items-center">
          <MyGwasiLogo />
          <form onSubmit={onSearchSubmit} className="flex-grow flex gap-4 items-center">
            <div className="relative flex-grow h-full">
              {!isSearchBarFocused && !inputValue && <CustomPlaceholder />}
              <TextField
                inputRef={searchInputRef} variant="outlined" size="small" placeholder="" value={inputValue} onChange={(e) => setInputValue(e.target.value)}
                fullWidth autoComplete="off" onFocus={() => setIsSearchBarFocused(true)} onBlur={() => setIsSearchBarFocused(false)}
                sx={{ "& .MuiOutlinedInput-root": { bgcolor: "#374151", color: "white", borderRadius: isSearchBarFocused ? "8px" : "50px", transition: "border-radius 0.1s ease-in-out", "& input::placeholder": { color: "transparent" }, }, "& .MuiOutlinedInput-notchedOutline": { borderColor: "#4b5563" }, }}
                InputProps={{ endAdornment: (<InputAdornment position="end"><IconButton aria-label="search" type="submit" edge="end" disabled={loading} sx={{ color: "#d1d5db" }}><SearchIcon /></IconButton></InputAdornment>), }}
              />
            </div>
            <Button
              variant="outlined" startIcon={<SwapVertIcon />} onClick={() => setSearchParams({ q: query, sort: sort === "new" ? "top" : "new" }, { replace: true })}
              sx={{ minWidth: "115px", color: "white", borderColor: "#4b5563", "&:hover": { borderColor: "white", bgcolor: "rgba(255, 255, 255, 0.08)" }, }}
            >
              <Box component="span" sx={{ display: "inline-flex", alignItems: "center", justifyContent: "center", position: "relative", width: "45px", height: "20px", overflow: "hidden", }}>
                <AnimatePresence><motion.span key={sort} initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.2 }} style={{ position: "absolute" }}>{sort === "new" ? "New" : "Top"}</motion.span></AnimatePresence>
              </Box>
            </Button>
            <IconButton onClick={() => setLayout((l) => (l === "grid" ? "list" : "grid"))} sx={{ color: "white", border: "1px solid #4b5563" }}>
              {layout === "grid" ? <ViewListIcon /> : <GridViewIcon />}
            </IconButton>
            <IconButton onClick={() => setIsSettingsOpen(true)} sx={{ color: "white", border: "1px solid #4b5563" }}>
              <SettingsIcon />
            </IconButton>
          </form>
        </Toolbar>
      </AppBar>

      <SettingsModal open={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} persistentFilter={persistentFilter} setPersistentFilter={setPersistentFilter} />

      <main ref={mainScrollRef} id="scrollableMain" className="flex-grow overflow-y-auto">
        {isInitialLoad ? (
          <div className="p-4">
            <div className={`grid ${layout === "grid" ? "grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "grid-cols-1"} gap-4`}>
              {Array.from({ length: 20 }).map((_, i) => layout === "grid" ? <PostCardSkeleton key={i} /> : <PostRowSkeleton key={i} />)}
            </div>
          </div>
        ) : (
          <>
            {error && <Box className="flex justify-center p-10"><Typography color="error">{error}</Typography></Box>}
            {!loading && allResults.length === 0 && query && (<div className="flex items-center justify-center h-full"><p className="text-2xl font-medium text-gray-600">No results found.</p></div>)}
            {!query && (<div className="flex items-center justify-center h-full"><p className="text-2xl font-medium text-gray-600">Enter a query to begin searching</p></div>)}
            {allResults.length > 0 && (
              <InfiniteScroll
                dataLength={displayedResults.length} next={handleLoadMore} hasMore={hasMoreToLoad} loader={<JumpingDotsLoader />}
                endMessage={<p className="text-center p-8 text-gray-500"><b>{allResults.length > 0 ? "You've reached the end!" : "No results found."}</b></p>}
                scrollableTarget="scrollableMain" className="p-4"
              >
                <div className="mb-2"><Typography variant="body2" className="text-center text-gray-400">Found {allResults.length} results.</Typography></div>
                <AnimatePresence>
                  <div className={`grid ${layout === "grid" ? "grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "grid-cols-1"} gap-4`}>
                    {displayedResults.map((post, index) =>
                      layout === "grid" ? (
                        <PostCard key={`${post.url}-${index}`} post={post} onAuthorClick={handleAuthorClick} highlightTerms={highlightTerms} />
                      ) : (
                        <PostRow key={`${post.url}-${index}`} post={post} onAuthorClick={handleAuthorClick} highlightTerms={highlightTerms} />
                      )
                    )}
                  </div>
                </AnimatePresence>
              </InfiniteScroll>
            )}
          </>
        )}
      </main>

      <Fade in={showScrollToTop}>
        <Fab color="primary" size="small" aria-label="scroll back to top" onClick={handleScrollTop} sx={{ position: "fixed", bottom: 16, right: 16 }}>
          <KeyboardArrowUpIcon />
        </Fab>
      </Fade>
    </div>
  );
}

export default App;
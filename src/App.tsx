/**
 * @file A feature-rich React frontend for the MyGWASI search engine.
 *
 * This application provides a user interface for searching Reddit posts.
 * Key features include:
 * - A persistent search bar that stores the last query in local storage.
 * - Dynamic sorting of results by 'new' or 'top'.
 * - Infinite scrolling to progressively load and display results.
 * - Highlighting of search terms within titles and snippets.
 * - Keyboard shortcuts for improved accessibility (Alt+Enter to focus search, Alt+S to sort).
 * - A clean, responsive, and animated UI built with Material-UI, Framer Motion, and Tailwind CSS.
 */

import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import InfiniteScroll from "react-infinite-scroll-component";

import SearchIcon from "@mui/icons-material/Search";
import SwapVertIcon from "@mui/icons-material/SwapVert";
import {
  AppBar,
  Box,
  Button,
  IconButton,
  InputAdornment,
  TextField,
  Toolbar,
  Typography,
} from "@mui/material";

// --- Constants ---

/**
 * The number of search results to display per page during infinite scrolling.
 */
const RESULTS_PER_PAGE = 52;

/**
 * The key used to store the user's last search query in local storage.
 */
const LOCAL_STORAGE_KEY = "mygwasi_lastQuery";

// --- Type Definitions ---

/**
 * Defines the structure of a single post object returned from the API.
 */
interface Post {
  url: string;
  date: string;
  score: number;
  author: string;
  title: string;
  flair: string;
  snippet?: string; // Snippet is optional
}

/**
 * Defines the structure of the API's response to a search query.
 */
interface ApiResponse {
  posts: Post[];
  total_results: number;
}

// --- API and Helper Functions ---

/**
 * The base URL for the backend API.
 * It is sourced from a Vite environment variable (VITE_API_BASE_URL),
 * providing a fallback to localhost for development.
 */
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000';

/**
 * Fetches all search results from the backend API for a given query and sort order.
 * @param query - The search string to send to the API.
 * @param sort - The desired sort order for the results ('new' or 'top').
 * @returns A promise that resolves to an ApiResponse object.
 * @throws Will throw an error if the network response is not successful.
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
 * This function filters out operators, field specifiers, and punctuation.
 * @param query - The raw user input query string.
 * @returns An array of strings, where each string is a term to be highlighted.
 */
const getQueryTextTerms = (query: string): string[] => {
  // Use regex to find all sequences of non-space characters or quoted phrases.
  const tokens = query.match(/"[^"]+"|\S+/g) || [];
  return tokens
    .filter(
      (token) =>
        !token.includes(":") &&
        !token.startsWith("-") &&
        !["(", ")", "or"].includes(token.toLowerCase())
    )
    .map((token) => token.replace(/"/g, "")); // Remove quotes from terms
};

// --- UI Components ---

/**
 * A React component that safely highlights specified terms within a text string.
 * It wraps matching terms in a `<strong>` tag for emphasis.
 * @param {object} props - The component props.
 * @param {string} props.text - The text content to display.
 * @param {string[]} props.terms - An array of terms to highlight within the text.
 * @returns A React fragment containing the text with highlighted terms.
 */
const Highlight = ({ text, terms }: { text: string; terms: string[] }) => {
  if (!terms.length || !text) {
    return <>{text}</>;
  }

  // Escape special regex characters in terms and create a case-insensitive regex.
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
        // Check if the current part is a term that should be highlighted.
        terms.some((term) => part.toLowerCase() === term.toLowerCase()) ? (
          <strong key={index}>{part}</strong>
        ) : (
          part
        )
      )}
    </>
  );
};

/**
 * A visually appealing loading indicator component with three jumping dots.
 * This is displayed while data is being fetched.
 * @returns The JSX element for the loading animation.
 */
const JumpingDotsLoader = () => {
  const containerVariants = { animate: { transition: { staggerChildren: 0.1 } } };
  const dotVariants = { initial: { y: 0 }, animate: { y: -10 } };
  const dotTransition = {
    duration: 0.4,
    repeat: Infinity,
    repeatType: "reverse",
    ease: "easeInOut",
  } as const;

  return (
    <Box
      className="flex justify-center items-center p-10"
      aria-label="Loading content"
    >
      <motion.div
        className="flex gap-2"
        variants={containerVariants}
        initial="initial"
        animate="animate"
      >
        <motion.div
          className="w-2 h-2 bg-gray-400 rounded-full"
          variants={dotVariants}
          transition={dotTransition}
        />
        <motion.div
          className="w-2 h-2 bg-gray-400 rounded-full"
          variants={dotVariants}
          transition={dotTransition}
        />
        <motion.div
          className="w-2 h-2 bg-gray-400 rounded-full"
          variants={dotVariants}
          transition={dotTransition}
        />
      </motion.div>
    </Box>
  );
};

/**
 * A card component that displays a single search result (a Post).
 * Includes post metadata, title, and an optional snippet with highlighting.
 * @param {object} props - The component props.
 * @param {Post} props.post - The post data to display.
 * @param {(author: string) => void} props.onAuthorClick - Callback function
 *   triggered when the post's author is clicked.
 * @param {string[]} props.highlightTerms - The search terms to highlight.
 * @returns The JSX element for the post card.
 */
const PostCard = ({
  post,
  onAuthorClick,
  highlightTerms,
}: {
  post: Post;
  onAuthorClick: (author: string) => void;
  highlightTerms: string[];
}) => {
  const handleAuthorClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onAuthorClick(post.author);
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ duration: 0.3 }}
      className="bg-gray-800 p-4 rounded-lg border border-gray-700 hover:border-blue-500 transition-colors duration-200 relative"
    >
      <a
        href={post.url}
        target="_blank"
        rel="noopener noreferrer"
        className="block"
      >
        {post.flair && (
          <div className="absolute top-3 right-3 bg-green-800 text-green-100 text-xs font-bold px-2 py-1 rounded-full">
            {post.flair}
          </div>
        )}
        <p className="text-sm text-gray-400">
          {post.date} • Score: {post.score} • by{" "}
          <button
            onClick={handleAuthorClick}
            className="underline hover:text-blue-400 transition-colors"
          >
            {post.author}
          </button>
        </p>
        <h3 className="text-lg text-gray-100 mt-1 pr-16">
          <Highlight text={post.title} terms={highlightTerms} />
          {post.snippet && (
            <span className="text-gray-500 italic ml-2">
              <Highlight text={post.snippet} terms={highlightTerms} />
            </span>
          )}
        </h3>
      </a>
    </motion.div>
  );
};

/**
 * The main application component that orchestrates the entire UI and logic.
 * @returns The main application JSX element.
 */
function App() {
  const [query, setQuery] = useState(
    () => localStorage.getItem(LOCAL_STORAGE_KEY) || ""
  );
  const [sort, setSort] = useState<"new" | "top">("new");
  const [allResults, setAllResults] = useState<Post[]>([]);
  const [displayedResults, setDisplayedResults] = useState<Post[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearchBarFocused, setIsSearchBarFocused] = useState(false);
  const [highlightTerms, setHighlightTerms] = useState<string[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  /**
   * Sets up global keyboard shortcuts for focusing the search bar and toggling sort order.
   */
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Alt+Enter to focus/blur the search input
      if (event.altKey && event.key === "Enter") {
        event.preventDefault();
        const searchInput = searchInputRef.current;
        if (searchInput) {
          document.activeElement === searchInput
            ? searchInput.blur()
            : searchInput.focus();
        }
      }
      // Alt+S to toggle sort order
      if (event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        setSort((prevSort) => (prevSort === "new" ? "top" : "new"));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  /**
   * An async callback to perform a search. It handles loading states,
   * errors, and updates the results.
   */
  const handleSearch = useCallback(async () => {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return;
    localStorage.setItem(LOCAL_STORAGE_KEY, trimmedQuery);
    setHighlightTerms(getQueryTextTerms(trimmedQuery));
    setLoading(true);
    setError(null);
    setHasSearched(true);

    try {
      const data = await fetchAllResults(trimmedQuery, sort);
      setAllResults(data.posts);
      setDisplayedResults(data.posts.slice(0, RESULTS_PER_PAGE));
    } catch (err) {
      setError("Failed to fetch results. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [query, sort]);

  /**
   * Triggers an initial search on component mount if a query exists in state
   * (e.g., loaded from local storage).
   */
  useEffect(() => {
    if (query) {
      handleSearch();
    }
  }, []); // Empty dependency array ensures this runs only once on mount.

  /**
   * Re-runs the search automatically whenever the sort order is changed,
   * provided that a search has already been performed.
   */
  useEffect(() => {
    if (hasSearched && query.trim()) {
      handleSearch();
    }
  }, [sort, hasSearched, handleSearch, query]);

  /**
   * Appends the next page of results to the displayed list.
   * This function is called by the InfiniteScroll component.
   */
  const handleLoadMore = () => {
    const currentLength = displayedResults.length;
    const nextResults = allResults.slice(
      currentLength,
      currentLength + RESULTS_PER_PAGE
    );
    setTimeout(() => {
      setDisplayedResults((prev) => [...prev, ...nextResults]);
    }, 500); // Artificial delay to improve UX
  };

  /**
   * Form submission handler for the search bar.
   */
  const onSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSearch();
    searchInputRef.current?.blur();
  };

  /**
   * Appends a 'u:author' term to the current query and focuses the search bar.
   * @param author - The author's username to add to the search query.
   */
  const handleAuthorClick = (author: string) => {
    const authorTerm = `u:${author}`;
    setQuery((prev) => `${prev.trim()} ${authorTerm}`.trim());
    searchInputRef.current?.focus();
  };

  const hasMoreToLoad = displayedResults.length < allResults.length;

  return (
    <div className="bg-gray-900 text-white h-screen flex flex-col">
      <AppBar
        position="sticky"
        sx={{
          bgcolor: "rgba(17, 24, 39, 0.8)",
          backdropFilter: "blur(8px)",
        }}
      >
        <Toolbar className="flex flex-wrap gap-4 p-2">
          <Typography variant="h6" className="font-bold">
            MyGWASI
          </Typography>
          <form onSubmit={onSearchSubmit} className="flex-grow flex gap-4">
            <TextField
              inputRef={searchInputRef}
              variant="outlined"
              size="small"
              placeholder="(Alt+Enter to focus, Alt+S to sort)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              fullWidth
              autoComplete="off"
              onFocus={() => setIsSearchBarFocused(true)}
              onBlur={() => setIsSearchBarFocused(false)}
              sx={{
                "& .MuiOutlinedInput-root": {
                  bgcolor: "#374151",
                  color: "white",
                  borderRadius: isSearchBarFocused ? "8px" : "50px",
                  transition: "border-radius 0.1s ease-in-out",
                },
                "& .MuiOutlinedInput-notchedOutline": {
                  borderColor: "#4b5563",
                },
              }}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      aria-label="search"
                      onClick={() => {
                        handleSearch();
                        searchInputRef.current?.blur();
                      }}
                      edge="end"
                      disabled={loading}
                      sx={{ color: "#d1d5db" }}
                    >
                      <SearchIcon />
                    </IconButton>
                  </InputAdornment>
                ),
              }}
            />

            <Button
              variant="outlined"
              startIcon={<SwapVertIcon />}
              onClick={() =>
                setSort((prev) => (prev === "new" ? "top" : "new"))
              }
              sx={{
                minWidth: "115px",
                color: "white",
                borderColor: "#4b5563",
                "&:hover": {
                  borderColor: "white",
                  bgcolor: "rgba(255, 255, 255, 0.08)",
                },
              }}
            >
              <Box
                component="span"
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  position: "relative",
                  width: "45px",
                  height: "20px",
                  overflow: "hidden",
                }}
              >
                <AnimatePresence>
                  <motion.span
                    key={sort}
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    transition={{ duration: 0.2 }}
                    style={{ position: "absolute" }}
                  >
                    {sort === "new" ? "New" : "Top"}
                  </motion.span>
                </AnimatePresence>
              </Box>
            </Button>
          </form>
        </Toolbar>
      </AppBar>

      <main id="scrollableMain" className="flex-grow overflow-y-auto">
        {loading && <JumpingDotsLoader />}
        {error && (
          <Box className="flex justify-center p-10">
            <Typography color="error">{error}</Typography>
          </Box>
        )}
        {!loading && !error && hasSearched && (
          <InfiniteScroll
            dataLength={displayedResults.length}
            next={handleLoadMore}
            hasMore={hasMoreToLoad}
            loader={<JumpingDotsLoader />}
            endMessage={
              <p className="text-center p-8 text-gray-500">
                <b>
                  {allResults.length > 0
                    ? "You've reached the end!"
                    : "No results found."}
                </b>
              </p>
            }
            scrollableTarget="scrollableMain"
            className="p-4"
          >
            <div className="mb-2">
              <Typography variant="body2" className="text-center text-gray-400">
                Found {allResults.length} results.
              </Typography>
            </div>
            <AnimatePresence>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {displayedResults.map((post, index) => (
                  <PostCard
                    key={`${post.url}-${index}`}
                    post={post}
                    onAuthorClick={handleAuthorClick}
                    highlightTerms={highlightTerms}
                  />
                ))}
              </div>
            </AnimatePresence>
          </InfiniteScroll>
        )}
        {!hasSearched && !loading && (
          <div className="flex items-center justify-center h-full">
            <p className="text-2xl font-medium text-gray-600">
              Enter a query to begin searching
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
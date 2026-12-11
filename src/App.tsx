import { type FormEvent, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSearch,
  Info,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { PortalLogo } from './components/PortalLogo';
import { ResultCard } from './components/ResultCard';
import type { PublicRecord, SearchApiError, SearchApiResponse, SearchStatus } from './types/search';
import { validateSearchInput } from './utils/clientValidation';

export default function App() {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [results, setResults] = useState<PublicRecord[]>([]);
  const [totalMatches, setTotalMatches] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [statusDetail, setStatusDetail] = useState('');
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const focusSearchBox = () => {
    inputRef.current?.focus();
    inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setQuery('');
    setResults([]);
    setTotalMatches(0);
    setTruncated(false);
    setStatusDetail('');
    setLastSearchedQuery('');
    setStatus('idle');
    inputRef.current?.focus();
  };

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const validation = validateSearchInput(query);
    if (!validation.valid) {
      setStatus('validation_error');
      setStatusDetail(validation.message || 'Please enter a valid name or mobile number.');
      setResults([]);
      setTotalMatches(0);
      setTruncated(false);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStatus('loading');
    setStatusDetail('');
    setResults([]);
    setLastSearchedQuery(validation.sanitized);

    try {
      const response = await fetch('/api/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query: validation.sanitized }),
        signal: controller.signal,
      });

      const data = (await response.json()) as SearchApiResponse | SearchApiError;

      if (!response.ok) {
        const errorData = data as SearchApiError;
        if (response.status === 400) {
          setStatus('validation_error');
          setStatusDetail(errorData.message);
          return;
        }
        if (response.status === 429) {
          setStatus('error');
          setStatusDetail(errorData.message);
          return;
        }

        setStatus('error');
        setStatusDetail('Unable to retrieve information. Please try again later.');
        return;
      }

      const payload = data as SearchApiResponse;
      if (!payload.results || payload.results.length === 0) {
        setResults([]);
        setTotalMatches(0);
        setTruncated(false);
        setStatus('empty');
        return;
      }

      setResults(payload.results);
      setTotalMatches(payload.totalMatches);
      setTruncated(payload.truncated);
      setStatus('success');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setStatus('error');
      setStatusDetail('Unable to retrieve information. Please try again later.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      {/* Top Bar Contract: 3 zones, single row */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            className="flex items-center gap-3 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-md"
          >
            <PortalLogo />
            <span>Citizen Information Portal</span>
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a
              href="#search-portal"
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Search
            </a>
            <a
              href="#how-it-works"
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#privacy"
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Data Privacy
            </a>
            <a
              href="#contact"
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Contact
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={focusSearchBox}
              className="min-h-[40px] rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Find Record
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero & Search Section */}
        <section
          id="search-portal"
          className="border-b border-slate-200 bg-slate-50/70 py-10 sm:py-14 lg:py-16"
        >
          <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
            <div className="text-center">
              <p className="text-xs font-semibold tracking-wider text-emerald-700 uppercase">
                Public Record Lookup · Verified Directory
              </p>
              <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl lg:text-5xl text-balance">
                Search Your Name &amp; Information
              </h1>
              <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
                Enter your full name, partial name, or 10-digit mobile number below to view your
                Serial Number and GP / Ward Name.
              </p>
            </div>

            <form
              onSubmit={handleSearch}
              noValidate
              className="mt-8 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm"
              role="search"
              aria-label="Search citizen records"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
                <div className="relative flex-1">
                  <label htmlFor="portal-search-input" className="sr-only">
                    Full name, partial name, or mobile number
                  </label>
                  <Search
                    className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    ref={inputRef}
                    id="portal-search-input"
                    type="text"
                    inputMode="search"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Enter full name, partial name, or mobile number (+91)..."
                    aria-describedby="search-input-hint"
                    className="h-13 w-full rounded-xl border border-slate-300 bg-white pl-12 pr-12 text-base text-slate-900 placeholder:text-slate-400 transition-colors focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                  {query.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClear}
                      aria-label="Clear search input"
                      className="absolute right-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={status === 'loading'}
                  className="inline-flex h-13 min-w-[140px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-6 text-base font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {status === 'loading' ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      <span>Searching</span>
                    </>
                  ) : (
                    <>
                      <Search className="h-5 w-5" aria-hidden="true" />
                      <span>Search</span>
                    </>
                  )}
                </button>
              </div>

              <p
                id="search-input-hint"
                className="mt-3 px-1 text-xs sm:text-sm text-slate-500"
              >
                Example: &ldquo;Rahul Kumar&rdquo;, &ldquo;Rahul&rdquo;, or &ldquo;9876543210&rdquo;
                (with or without +91).
              </p>
            </form>
          </div>
        </section>

        {/* Search Results Section */}
        <section
          aria-live="polite"
          aria-busy={status === 'loading'}
          className="py-10 sm:py-12"
        >
          <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
            {status === 'idle' && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-6 py-10 text-center">
                <FileSearch
                  className="mx-auto h-9 w-9 text-blue-700"
                  aria-hidden="true"
                />
                <p className="mt-3 text-base font-medium text-slate-800">
                  Enter your name or mobile number to find your details.
                </p>
                <p className="mt-1.5 text-sm text-slate-500">
                  Your mobile number is used only for verification and is never displayed in search results.
                </p>
              </div>
            )}

            {status === 'loading' && (
              <div className="space-y-4">
                <div className="flex items-center justify-center gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-6 py-5 text-blue-900">
                  <Loader2 className="h-5 w-5 animate-spin text-blue-700 shrink-0" aria-hidden="true" />
                  <p className="text-base font-medium">Searching your information...</p>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2" aria-hidden="true">
                  {[0, 1].map((item) => (
                    <div
                      key={item}
                      className="rounded-xl border border-slate-200 bg-white p-6 animate-pulse"
                    >
                      <div className="h-4 w-28 rounded bg-slate-200" />
                      <div className="mt-6 space-y-4">
                        <div className="h-4 w-full rounded bg-slate-100" />
                        <div className="h-4 w-3/4 rounded bg-slate-100" />
                        <div className="h-4 w-5/6 rounded bg-slate-100" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {status === 'validation_error' && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-amber-900"
              >
                <Info className="mt-0.5 h-5 w-5 text-amber-700 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold">Check your search entry</p>
                  <p className="mt-1 text-sm text-amber-800">{statusDetail}</p>
                </div>
              </div>
            )}

            {status === 'empty' && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-6 py-10 text-center">
                <AlertCircle
                  className="mx-auto h-9 w-9 text-slate-500"
                  aria-hidden="true"
                />
                <p className="mt-3 text-base font-semibold text-slate-900">
                  Sorry! No matching information found.
                </p>
                <p className="mt-1.5 text-sm text-slate-600">
                  No records matched &ldquo;{lastSearchedQuery}&rdquo;. Please check the spelling or
                  try searching with your 10-digit mobile number.
                </p>
              </div>
            )}

            {status === 'error' && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-red-900"
              >
                <AlertCircle className="mt-0.5 h-5 w-5 text-red-700 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold">Search temporarily unavailable</p>
                  <p className="mt-1 text-sm text-red-800">
                    {statusDetail || 'Unable to retrieve information. Please try again later.'}
                  </p>
                </div>
              </div>
            )}

            {status === 'success' && (
              <div>
                <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-5 py-4">
                  <div className="flex items-center gap-2.5 text-emerald-900">
                    <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />
                    <p className="text-sm sm:text-base font-semibold">
                      {results.length > 1
                        ? 'Multiple records found. Please check your details.'
                        : 'Matching record found.'}
                    </p>
                  </div>
                  <p className="text-sm font-medium text-emerald-800 tabular-nums">
                    {totalMatches} {totalMatches === 1 ? 'record' : 'records'} found
                    {truncated ? ` · Showing top ${results.length}` : ''}
                  </p>
                </div>

                {truncated && (
                  <p className="mb-4 text-sm text-slate-600">
                    Too many records matched &ldquo;{lastSearchedQuery}&rdquo;. Enter a fuller name or
                    your mobile number to narrow the list.
                  </p>
                )}

                <div
                  className={`grid grid-cols-1 gap-5 ${
                    results.length > 1 ? 'md:grid-cols-2' : 'max-w-xl mx-auto'
                  }`}
                >
                  {results.map((record, index) => (
                    <ResultCard key={record.id} record={record} index={index} />
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* How It Works & Privacy Section */}
        <section
          id="how-it-works"
          className="border-t border-slate-200 bg-slate-50/60 py-12 sm:py-16"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                How Public Search Works
              </h2>
              <p className="mt-2 text-base text-slate-600">
                Designed for quick citizen lookup across smartphones, tablets, and desktop computers.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <p className="text-xs font-semibold tracking-wider text-blue-700 uppercase">
                  01 · Flexible Search
                </p>
                <h3 className="mt-2 text-lg font-semibold text-slate-900">
                  Name or Mobile Number
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Search using a full or partial name regardless of uppercase or extra spaces, or
                  enter an Indian mobile number with or without +91.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <p className="text-xs font-semibold tracking-wider text-emerald-700 uppercase">
                  02 · Instant Lookup
                </p>
                <h3 className="mt-2 text-lg font-semibold text-slate-900">
                  Verify Serial &amp; GP / Ward
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  View your official Name, Serial Number, and GP / Ward Name directly from the live
                  spreadsheet without downloading files.
                </p>
              </div>

              <div id="privacy" className="rounded-xl border border-slate-200 bg-white p-6">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-emerald-700 uppercase">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>03 · Privacy Protected</span>
                </div>
                <h3 className="mt-2 text-lg font-semibold text-slate-900">
                  Mobile Numbers Stay Hidden
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  Phone numbers are never returned to the browser or shown on result cards. Records
                  are strictly read-only for public visitors.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer with Contact Information Placeholder */}
      <footer id="contact" className="border-t border-slate-200 bg-white py-10">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
            <div>
              <div className="flex items-center gap-2.5 text-base font-bold text-slate-900">
                <PortalLogo />
                <span>Citizen Information Portal</span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Official public lookup directory for verifying citizen serial numbers and Gram
                Panchayat / Ward details.
              </p>
            </div>

            <div>
              <h2 className="text-sm font-semibold text-slate-900">Public Helpdesk Contact</h2>
              <ul className="mt-3 space-y-2.5 text-sm text-slate-600">
                <li className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  <span>Gram Panchayat / Municipal Office (Address Placeholder)</span>
                </li>
                <li className="flex items-center gap-2">
                  <Phone className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                  <span className="tabular-nums">+91 00000 00000 (Office Helpline)</span>
                </li>
                <li className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
                  <span>helpdesk@publicportal.example</span>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-sm font-semibold text-slate-900">Office Assistance Hours</h2>
              <p className="mt-3 text-sm text-slate-600">
                Monday – Saturday · 10:00 AM – 5:00 PM
              </p>
              <p className="mt-2 text-sm text-slate-500">
                If your record is missing or needs correction, please visit your local GP / Ward
                office with valid identification.
              </p>
            </div>
          </div>

          <div className="mt-8 border-t border-slate-100 pt-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs text-slate-500">
            <p>© {new Date().getFullYear()} Citizen Information Portal. Public Read-Only Directory.</p>
            <p>Data synced securely from official spreadsheet records.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

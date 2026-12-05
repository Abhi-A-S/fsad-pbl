# ResearchForge

ResearchForge is a scholarly research discovery and personal knowledge management platform built on the MERN stack. It helps researchers, students, and independent scholars ingest academic literature, verify and enrich bibliographic metadata without losing provenance, organize papers into thematic collections and topics, discover conceptual links via semantic search, and explore citation, topic, and similarity neighborhoods in an interactive knowledge graph.

---

## 1. Key Features

- **User Registration & Authentication**: Email/password registration and login backed by `bcryptjs` password hashing and signed JWT sessions stored in `HttpOnly` cookies, with automatic session hydration (`/api/auth/me`) and clean logout.
- **DOI Import & Multi-Agency Resolution**: Look up bibliographic metadata by DOI using registration-agency-aware resolution across Crossref, DataCite, arXiv Atom API (`10.48550/arXiv.*` and `arxivId` support), and OpenAlex non-destructive supplementation, review/edit fields before saving, assign initial collections, prevent duplicate DOIs per user, or enter papers manually.
- **Metadata Enrichment**: Non-destructive inline OpenAlex metadata enrichment on saved paper dossiers with candidate disambiguation and field-level diff selection (`add` vs. `update`).
- **Personal Research Library**: Owner-isolated paper catalog with database-level pagination, tag filtering, and detailed publication dossiers (title, authors, year, publication date, venue, publisher, DOI, arXiv ID, abstract, tags, and cascading delete cleanup).
- **Keyword & Semantic Search**: Full-text/regex keyword search (with DOI prioritization) alongside vector similarity search over paper abstracts using Gemini embeddings (`gemini-embedding-001`) and application-side cosine similarity.
- **Background Embedding Processing**: Database-backed background worker (`PaperEmbedding` + `embeddingWorker`) that queues, generates, reconciles, and supports manual retries (`POST /api/papers/:id/embedding/retry`) for paper embeddings.
- **Thematic Collections**: Create and manage named collections, assign or remove papers from collections, and access pinned collection shortcuts from the navigation shell.
- **Research Topics & Tag-to-Topic Conversion**: First-class `Topic` entities linked to papers via `GraphEdge` (`topic_membership`), complete with color/slug metadata, topic detail pages, and cursor-batched Tag-to-Topic conversion with dry-run previews and untouched `Paper.tags`.
- **Incoming & Outgoing Citations**: Extract outgoing references (up to 100 per run) from OpenAlex/Crossref with preview (`dryRun`) and partial-failure diagnostics, manually link library or external references, filter by provenance (`Manual`, `OpenAlex`, `Crossref`), and view both outgoing references and incoming library citations.
- **Interactive Knowledge Graph**: Cytoscape.js visualization (`CoSE`, `Concentric`, `Breadthfirst`) combining citation, topic, and semantic similarity relationships, with relation toggles, citation direction and traversal depth (`1–3` hops), external reference toggle, debounced similarity threshold (`0.55–1.00`), node/edge inspector, `"Explore From Here"` recentering, and a keyboard-accessible node index.

---

## 2. Technology Stack

| Category | Technology | Package / Version |
| :--- | :--- | :--- |
| **Frontend** | React, React DOM, React Router | `react` (`^19.0.0`), `react-dom` (`^19.0.0`), `react-router-dom` (`^7.2.0`) |
| | Styling & UI Tooling | Tailwind CSS (`^4.0.0`), `@tailwindcss/vite` (`^4.0.0`), `lucide-react` (`^1.16.0`) |
| | Graph Visualization | Cytoscape.js (`cytoscape ^3.35.0`) |
| | Build Tooling | Vite (`^6.0.0`), `@vitejs/plugin-react` (`^4.3.0`) |
| **Backend** | Runtime & Framework | Node.js (22 LTS recommended, ES Modules), Express (`^5.3.0`) |
| | Auth & Security | `jsonwebtoken` (`^9.0.3`), `bcryptjs` (`^3.0.3`), `helmet` (`^8.3.0`), `cors` (`^2.8.6`), `cookie-parser` (`^1.4.7`), `dotenv` (`^18.0.9`) |
| | External Metadata APIs | Crossref, DataCite, arXiv Atom API, OpenAlex |
| **Database** | MongoDB & ODM | MongoDB (local or Atlas), Mongoose (`^9.12.0`) |
| **AI & Semantic Search** | Embeddings & Similarity | Google Gemini Embeddings API (`gemini-embedding-001` via REST), application-side cosine similarity |
| **Testing & Dev Tools** | Backend Testing | Node.js built-in test runner (`node --test`) |
| | Frontend Testing | Vitest (`^5.1.1`), React Testing Library (`^16.3.3`), `@testing-library/jest-dom` (`^8.0.0`), `@testing-library/user-event` (`^14.6.13`), `jsdom` (`^31.0.1`) |

---

## 3. Application Architecture

ResearchForge uses a modular three-tier MERN architecture:

- **React Frontend (`client/`)**: Single-page application served by Vite in development (proxying `/api` requests to the Express server on port `5000`). Uses React Context (`AuthContext`, `LibraryContext`) and native `fetch` service modules (`authApi`, `paperApi`, `collectionApi`, `topicApi`, `graphApi`) with `credentials: 'include'` for cookie-based authentication.
- **Express API Server (`server/`)**: Follows a strict separation of responsibilities across routes, controllers, services, middleware, models, and a background worker:
  - **Middleware**: `helmet`, `cors`, `cookie-parser`, JWT authentication (`authenticate`), and centralized error handling.
  - **Controllers & Services**: Orchestrate bibliographic lookups (Crossref -> DataCite/arXiv), OpenAlex metadata enrichment, citation extraction, topic/graph edge persistence, and semantic query embedding/scoring.
  - **Background Worker (`embeddingWorker.js`)**: Runs inside the Node.js server process (when enabled) to poll for pending `PaperEmbedding` jobs and reconcile missing or stale embeddings.
- **MongoDB Database**: Stores `User`, `Paper`, `Collection`, `Topic`, `PaperEmbedding`, and `GraphEdge` documents with owner-scoped indexes for data isolation and paginated queries.

```mermaid
flowchart TB
    Client["React SPA (Vite / client)"]
    API["Express.js API Server (server)"]
    Worker["In-Process Embedding Worker"]
    DB["MongoDB (Mongoose ODM)"]
    ExtMeta["Crossref / DataCite / arXiv / OpenAlex"]
    Gemini["Gemini Embeddings API"]

    Client <-->|"JSON over HTTP + HttpOnly JWT Cookie"| API
    API <-->|"Mongoose Models (User, Paper, Collection, Topic, PaperEmbedding, GraphEdge)"| DB
    API -->|"DOI Lookup, Enrichment, Citations"| ExtMeta
    API -->|"Query Embedding (Semantic Search)"| Gemini
    Worker <-->|"Poll & Persist Embeddings"| DB
    Worker -->|"Document Embedding"| Gemini
```

---

## 4. Project Structure

```text
fsad-pbl/
├── client/                         # React + Vite frontend
│   ├── src/
│   │   ├── components/             # Shared UI primitives (ui/), graph/ components, citations, route guards
│   │   ├── context/                # AuthContext and LibraryContext
│   │   ├── layouts/                # AppLayout (responsive navigation shell)
│   │   ├── pages/                  # Dashboard, Library, ImportDoi, PaperDetail, Collections, Topics, KnowledgeGraph, Auth
│   │   ├── services/               # Fetch API clients (auth, papers, collections, topics, graph)
│   │   ├── utils/                  # Graph data transformers and client helpers
│   │   ├── App.jsx                 # Client route definitions
│   │   └── main.jsx                # React entrypoint
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── server/                         # Express.js API + background embedding worker
│   ├── src/
│   │   ├── config/                 # Environment config, database connection
│   │   ├── controllers/            # Request handlers (auth, papers, collections, topics, graph)
│   │   ├── middleware/             # Auth verification and error handling
│   │   ├── models/                 # Mongoose schemas (User, Paper, Collection, Topic, PaperEmbedding, GraphEdge)
│   │   ├── routes/                 # /api/health, /api/auth, /api/papers, /api/collections, /api/topics, /api/graph
│   │   ├── services/               # Crossref, DataCite/arXiv, OpenAlex, enrichment, citations, embeddings, graph queries
│   │   ├── workers/                # Background embedding worker
│   │   ├── app.js                  # Express application setup
│   │   └── server.js               # HTTP server & worker lifecycle entrypoint
│   ├── tests/                      # Backend unit and integration tests (helpers, models, routes, services, workers)
│   └── package.json
├── scripts/
│   └── dev.js                      # Concurrent client + server dev runner
├── .env.example                    # Environment configuration template
├── package.json                    # Root convenience scripts
├── LICENSE                         # Apache License 2.0
└── README.md
```

---

## 5. Prerequisites

- **Node.js**: Version 22 LTS or newer recommended (uses ES Modules and built-in `node:test`).
- **npm**: Included with Node.js (npm 10+ recommended).
- **MongoDB**: A running local `mongod` instance or an accessible MongoDB connection URI.
- **Optional External Credentials**:
  - `GEMINI_API_KEY`: Required only if you want to generate semantic embeddings and run semantic search / semantic graph edges. The rest of the application starts and operates without it.
  - `CROSSREF_MAILTO`: Optional contact email recommended for Crossref API polite-pool requests.

---

## 6. Installation and Setup

1. **Clone the repository**

   ```bash
   git clone https://github.com/Abhi-A-S/fsad-pbl.git
   cd fsad-pbl
   ```

2. **Install dependencies for both `server` and `client`**

   ```bash
   npm run install:all
   ```

3. **Create your `.env` file from the template**

   ```bash
   cp .env.example .env
   ```

4. **Configure environment variables in `.env`**

   Update at least `MONGODB_URI` (if not using local default `mongodb://127.0.0.1:27017/researchforge`) and `JWT_SECRET` (generate a strong random secret for non-local use):

   ```bash
   node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
   ```

   Optionally add `GEMINI_API_KEY` and `CROSSREF_MAILTO`.

5. **Start MongoDB**

   Ensure your local MongoDB daemon is running (for example on Linux systemd, macOS Homebrew, or directly via `mongod`), or point `MONGODB_URI` to an accessible MongoDB instance.

6. **Start the development environment**

   ```bash
   npm run dev
   ```

   - Frontend client: `http://localhost:5173`
   - Backend API: `http://localhost:5000`
   - Health check: `http://localhost:5000/api/health`

---

## 7. Environment Variables

All supported variables are defined in `.env.example` and loaded by `server/src/config/env.js`:

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `NODE_ENV` | No | `development` | Runtime mode (`development`, `production`, or `test`). |
| `PORT` | No | `5000` | TCP port for the Express API server. |
| `CLIENT_URL` | No | `http://localhost:5173` | Allowed frontend origin for CORS (`credentials: true`). |
| `MONGODB_URI` | Yes (non-default DB) | `mongodb://127.0.0.1:27017/researchforge` | MongoDB connection string. Use `127.0.0.1` locally to avoid IPv6 resolution issues. |
| `JWT_SECRET` | Yes (production) | Dev-only fallback | Secret key used to sign and verify JWT authentication tokens. Replace the template placeholder before deploying. |
| `JWT_EXPIRES_IN` | No | `1d` | Token lifetime accepted by `jsonwebtoken` (e.g., `1d`, `7d`, `2h`). |
| `AUTH_COOKIE_NAME` | No | `rf_token` | Name of the `HttpOnly` session cookie. |
| `CROSSREF_MAILTO` | No | `""` | Contact email sent in Crossref polite-pool requests; omitted if blank or invalid. |
| `GEMINI_API_KEY` | No (required for embeddings) | `""` | Google Gemini API key (free tier supported) used by semantic embedding generation and semantic search queries. |
| `EMBEDDING_PROVIDER` | No | `gemini` | Embedding provider identifier (`gemini` is currently supported). |
| `EMBEDDING_MODEL` | No | `gemini-embedding-001` | Gemini embedding model identifier. |
| `EMBEDDING_DIMENSIONS` | No | `768` | Output embedding vector dimensions (`1..3072`). |
| `EMBEDDING_TIMEOUT_MS` | No | `25000` | Outbound embedding API request timeout in ms (`1000..59999`). |
| `EMBEDDING_WORKER_ENABLED` | No | `true` in `development`, `false` in `test`/`production` | Enables the in-process background embedding worker. |
| `EMBEDDING_WORKER_POLL_MS` | No | `5000` | Worker polling interval in ms when idle (`>= 100`). |
| `EMBEDDING_WORKER_RECONCILE_MS` | No | `900000` | Periodic reconciliation and orphan-cleanup interval in ms (`>= 1000`). |
| `EMBEDDING_WORKER_CONCURRENCY` | No | `1` | Single-process embedding worker concurrency (`1..3`). |

---

## 8. Available Commands

Run these commands from the repository root (`fsad-pbl/`):

| Command | Description |
| :--- | :--- |
| `npm run install:all` | Install dependencies in both `server/` and `client/`. |
| `npm run setup` | Alias for `npm run install:all`. |
| `npm run dev` | Start both Express (`5000`) and Vite (`5173`) concurrently via `scripts/dev.js`. |
| `npm test` | Run backend tests followed by frontend tests (`test:server && test:client`). |
| `npm run test:server` | Run the backend `node --test` suite (`server/`). |
| `npm run test:client` | Run the frontend Vitest suite (`client/`). |
| `npm run build` | Build the production React bundle in `client/dist/`. |

Additional package-level scripts:
- `npm start --prefix server` — Start the Express server (`node src/server.js`).
- `npm run preview --prefix client` — Preview the built frontend bundle locally.
- `npm run test:watch --prefix client` — Run Vitest in interactive watch mode.

---

## 9. Current Project Status and Limitations

ResearchForge is an active academic full-stack project with working authentication, DOI/manual paper ingestion, OpenAlex metadata enrichment, keyword and Gemini-backed semantic search, collections, topics, citation extraction/management, and a Cytoscape knowledge graph.

Current scope boundaries and limitations:
- **Single-User Libraries**: Every library, collection, topic, and graph query is strictly isolated to the owning user. Multi-user collaboration, shared workspaces, and role-based access control (RBAC) are **not** implemented.
- **No PDF Storage or Viewing**: Papers store bibliographic metadata and external links rather than uploaded PDF files or in-browser PDF annotations.
- **Semantic Search Availability**: Semantic search and semantic graph links require a valid `GEMINI_API_KEY` and completed background embeddings.
- **Development Status**: Built and verified as an academic project using automated tests and local development verification; it has not undergone production deployment hardening, security penetration testing, or hosted load testing.

---

## 10. Future Improvements

Potential areas for future exploration (not committed roadmap items; architecture and technology choices may be revisited as requirements evolve):
- Shared team workspaces with role-based permissions.
- PDF ingestion, viewing, and structured annotation workflows.
- Expanded automated metadata/citation providers and optional auxiliary processing services if specialized NLP/PDF workloads outgrow Node.js.

---

## 11. License

This project is licensed under the **Apache License 2.0**. See [LICENSE](LICENSE) for the full license text.

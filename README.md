# Orchestra

Orchestra is an AI-assisted project planning and workflow platform built as a full-stack final-year project. It converts a Business Requirements Document (BRD) into a structured project plan, organizes epics, stories, and tasks, assigns work based on team roles and skills, and keeps project progress synchronized through an interactive orchestration system.

## Features

- **Authentication** — Email/password login and Firebase Google sign-in with secure HTTP-only session cookies.
- **Project management** — Create, view, update, and delete projects.
- **BRD handling** — Upload and replace BRD documents, with text extraction and project context generation.
- **AI planning** — Generate epics, stories, tasks, estimates, dependencies, and schedules from requirements.
- **Plan review** — The Critic Agent checks every plan for missed requirements, missing dependencies and unrealistic estimates, and the Planning Agent fixes what it finds before the plan reaches you.
- **Multi-agent orchestration** — An Orchestrator routes project events to specialised agents (Planning, Critic, Reporting) that share one Project Memory; deterministic engines do the scheduling, assignment and metrics.
- **Team management** — Invite members, assign roles and skills, and track team capacity.
- **Automatic assignment** — Match tasks to exact roles or compatible roles and mark unavailable work for manual assignment.
- **Scheduling** — Calculate task dates, sprint allocations, dependencies, blocked work, and deadline risks.
- **Project views** — Summary, backlog, board, development, team, and AI orchestrator interfaces.
- **GitHub integration** — Connect a GitHub account, link repositories, and see branches, commits, and pull requests on the tasks they belong to.
- **Reports** — Sprint and project burndown, velocity, and status reports written by the Reporting Agent.
- **Members** — Each person's tasks, workload across projects, and pace, with who is free, overloaded, or needs support.
- **Plans and billing** — A 30-day free trial of Pro (one per email), Starter, Pro, Business and Enterprise plans with project, member and AI-run limits, a public pricing page, and a Billing page with usage and invoices.
- **Agents page** — Every agent and automation with its models, triggers and activity, and the settings that control them, for one project or all at once.
- **Audit trail** — Record agent actions and approval decisions for review.

## Tech Stack

### Client

- React 19
- Vite 8
- React Router 7
- Firebase Authentication
- Lucide React
- Plain CSS

### Server

- Node.js
- Express 5
- MongoDB with Mongoose
- JWT authentication
- Firebase Admin
- OpenAI-compatible LLM APIs
- Multer, Mammoth, and unpdf for document uploads and extraction
- Nodemailer for invitation emails

## Project Structure

```text
.
├── client/
│   ├── public/
│   └── src/
│       ├── components/
│       ├── context/
│       ├── hooks/
│       ├── lib/
│       ├── pages/
│       └── styles/
└── server/
    ├── src/
    │   ├── ai/
    │   ├── config/
    │   ├── controllers/
    │   ├── middleware/
    │   ├── models/
    │   ├── routes/
    │   └── utils/
    └── test/
```

## Prerequisites

- Node.js 20 or later
- npm
- MongoDB, local or hosted
- A Firebase project
- An OpenAI-compatible LLM provider API key (optional for core API usage)

## Environment Setup

### Server

Copy the example environment file:

```bash
cd server
cp .env.example .env
```

Update `.env` with your configuration:

| Variable | Description | Required |
|---|---|---|
| `PORT` | API server port, normally `5000` | No |
| `NODE_ENV` | Runtime environment | No |
| `MONGO_URI` | MongoDB connection URI | Yes |
| `CLIENT_URL` | Frontend address for CORS, emails and redirects. Several may be listed, comma-separated; the first is used in links. A trailing `/` is ignored. | Yes for browser access |
| `JWT_SECRET` | Secret used to sign session tokens | Yes |
| `JWT_EXPIRES_IN` | Session duration, for example `7d` | No |
| `FIREBASE_PROJECT_ID` | Firebase project ID used for Google authentication verification | Yes |
| `SMTP_*` / `MAIL_FROM` | SMTP email settings for team invitations (`SMTP_SECURE` overrides the TLS mode the port implies) | No |
| `LLM_BASE_URL` | OpenAI-compatible API base URL | For AI features |
| `LLM_API_KEY` | LLM provider API key | For AI features |
| `LLM_MODEL_PLANNER` | Model used for planning | No |
| `LLM_MODEL_FAST` | Model used for faster agent operations | No |
| `LLM_TPM_LIMIT` | Optional token pacing limit | No |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub OAuth App for "Connect with GitHub" | No (personal access tokens work without it) |
| `GITHUB_CALLBACK_URL` | OAuth callback, defaults to `CLIENT_URL` + `/api/github/callback` | No |
| `GITHUB_WEBHOOK_URL` | Public URL of `/api/github/webhook` for live updates | No (repositories are polled without it) |
| `GITHUB_SYNC_MINUTES` | Minutes between background syncs, `0` to disable | No |

### Client

Copy the example environment file:

```bash
cd client
cp .env.example .env
```

Add the Firebase web configuration and, if needed, where the backend API lives:

```dotenv
FIREBASE_API_KEY=
FIREBASE_AUTH_DOMAIN=
FIREBASE_PROJECT_ID=
FIREBASE_APP_ID=

API_URL=
API_PROXY_TARGET=http://localhost:5000
```

| Variable | Description |
|---|---|
| `API_URL` | Base URL of the API server, without `/api`, e.g. `https://api.example.com`. Leave empty to call `/api` on the app's own origin. |
| `API_PROXY_TARGET` | Development only: where the Vite dev server forwards `/api` requests. Defaults to `http://localhost:5000`. |

All API calls go through `client/src/lib/api.js`, which builds every URL from `API_URL`.

Browser code can read a variable only if its name starts with a prefix listed in `envPrefix` in `client/vite.config.js` (`FIREBASE_`, `API_URL`). Add a new prefix there before using one. Those values are built into the public JavaScript bundle, so none of them may be a secret. The Firebase web config and the API address are public by design. `API_PROXY_TARGET` matches no prefix: only `vite.config.js` reads it, so it never reaches the bundle. On Vercel, set these in Project Settings → Environment Variables. They are read at build time, so redeploy after changing them.

## Installation and Running

Install dependencies for both applications:

```bash
cd server
npm install

cd ../client
npm install
```

Start MongoDB, then run the API server:

```bash
cd server
npm run dev
```

The API runs at `http://localhost:5000` by default.

In a separate terminal, start the React client:

```bash
cd client
npm run dev
```

The application runs at `http://localhost:5173` by default.

## GitHub Integration (Development tab)

The Development tab links code to tasks. Any branch, commit, or pull request that mentions a task key such as `MBP-12` appears on that task:

```bash
git checkout -b MBP-12-login-form           # branch name
git commit -m "MBP-12 Add form validation"   # commit message
# pull request title: "MBP-12 Login form", or open it from a task branch
```

Keys are not case sensitive. Commits made on a task branch stay linked to the task after the merge, even without the key in their message.

**Connecting.** Open a project's Development tab and either:

- click **Connect with GitHub** (needs an OAuth App, see below), or
- paste a personal access token: a [classic token](https://github.com/settings/tokens/new?scopes=repo,read:user&description=Orchestra) with the `repo` scope, or a fine-grained token with read access to contents, metadata, and pull requests (write access to contents lets Orchestra create branches).

Tokens are stored encrypted (AES-256-GCM, key derived from `JWT_SECRET`) and never sent to the browser. Then link one or more repositories to the project.

**OAuth App setup (optional).** At [GitHub → Settings → Developer settings → OAuth Apps](https://github.com/settings/developers), create an app with:

- Homepage URL: `http://localhost:5173`
- Authorization callback URL: `http://localhost:5173/api/github/callback`

Put its Client ID and a generated client secret in `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, then restart the server.

**What it does.**

- Imports every branch, the last 90 days of commits on the default branch, commits on task branches (with how far each is ahead of and behind the default branch), and recent pull requests.
- Shows activity by task, plus pull request, branch, and commit lists. The board shows a git indicator on each card, and the task drawer has a Development section with a **Create branch** button.
- Optionally moves tasks along the board: a new branch, commit, or draft pull request moves a To Do task to In Progress, and an opened pull request moves it to In Review. Done is never automatic: after a merge the task shows "Ready to verify", and the manager confirms the acceptance criteria. Every move is recorded in the task history with the `github` agent.

**Keeping in sync.** Orchestra syncs when the Development tab is opened (if the data is over a minute old), on **Sync now**, and every `GITHUB_SYNC_MINUTES` in the background. For instant updates, expose the server publicly (for example with ngrok) and set `GITHUB_WEBHOOK_URL`. Repositories linked afterwards get a webhook for push and pull request events, and its deliveries are verified with an HMAC signature.

## Plans and billing

Plans, prices and limits are defined in one file, `server/src/config/plans.js`; the pricing page, the Billing page and every limit check read from it. Prices are in US dollars, and a yearly plan costs ten months.

| Plan | Price | Projects | Team members | AI runs a month | Adds |
|---|---|---|---|---|---|
| Free trial | $0 for 30 days, once per email | 3 | 10 | 100 | Everything in Pro |
| Starter | $12 a month, $120 a year | 3 | 5 | 200 | AI planning, Orchestrator chat, scheduling, every project view, burndown and velocity |
| Pro | $39 a month, $390 a year | 15 | 25 | 1,500 | Critic Agent, AI status reports, GitHub integration, client request portal |
| Business | $99 a month, $990 a year | Unlimited | 100 | 5,000 | Priority support |
| Enterprise | Custom (contact sales) | Unlimited | Unlimited | Custom | Custom limits, your own LLM, onboarding and uptime agreement |

- **Free trial.** It starts when the account is created. Each email gets one trial: the claim is stored apart from the account (`TrialClaim`), so deleting an account and signing up again does not start another, and Gmail addresses are compared without dots or `+tags`.
- **When a trial or plan ends**, projects stay and can still be opened and updated. AI agents, new projects and invitations pause until a plan is chosen, and the client request portal goes offline.
- **Limits** are checked on the server (`server/src/billing/`): creating a project, inviting a member, every AI run (planning, chat, status reports, client portal replies, including planning that starts on its own after a BRD upload or a client request), and the Pro features. A refused request returns `402` with `code: "plan_required"`, and the app shows the reason with a link to the Billing page.
- **An AI run** is one piece of AI work that used the LLM. Runs are counted per month from the day the plan started, also on yearly plans.
- **Demo payments.** No payment gateway is connected: choosing a plan activates it immediately and records an invoice marked as not charged. Paid plans renew on their own until cancelled; a cancelled plan stays active until the end of its period. A gateway (Stripe, Razorpay) can replace `checkout()` in `server/src/billing/service.js`.

## Agents page

**Agents** in the sidebar lists the four AI agents (Orchestrator, Planning, Critic, Reporting) and the two automations that act on projects without an LLM (the scheduling engine and GitHub sync).

- **Connection.** The LLM provider, the planner and fast models, and the rate limit, as set in `server/.env`. The API key is never shown.
- **Each agent** shows what it does and with which model and reasoning effort, when it runs, and its activity over the last 30 days across your projects: runs, failures, audit-trail decisions, LLM calls and tokens. The model for each skill is defined once in the agent's file and used for both the LLM call and this page, so the page always shows what actually runs. The Critic Agent works inside the Planning Agent's runs, so its LLM use is counted there.
- **Settings** apply to one project or to all of them. They are the approval switches each agent checks (the same ones as on a project's AI tab), the Critic Agent's switches (review plans; send epics back for revision), and whether GitHub activity moves tasks on the board. Every change is recorded in each project's audit trail.

## Critic Agent

Every plan the Planning Agent makes is reviewed before the manager sees it or it is written to the backlog.

1. **Rule checks** (`server/src/ai/engine/planCheck.js`, deterministic and unit-tested) find the structural problems: a requirement no epic covers, a requirement an epic lists but no story delivers, empty epics or stories, tasks without acceptance criteria, tasks over 40 hours, duplicate tasks, and tasks that depend on each other in a loop.
2. **The Critic Agent** (`server/src/ai/agents/criticAgent.js`) reviews what needs judgment: work a requirement needs that nobody plans, missing or false dependencies, unrealistic estimates, untestable acceptance criteria, unsuitable roles, and non-functional requirements the plan ignores. It is given the rule findings so it does not repeat them, and it places each uncovered requirement in the epic it belongs to.
3. **One revision round** (`server/src/ai/orchestrator/critique.js`). Epics with high or medium issues go back to the Planning Agent with the problems to fix; low issues are only shown. A revision that fails, comes back empty, or delivers fewer requirements than the original is discarded, and the original epic is kept.
4. **A final check** of the revised plan records what remains. The review is shown with the plan in Pending approvals, or as *Plan review* on the AI tab once the plan is applied, and both agents' decisions are in the audit trail.

Both steps can be switched off per project on the Agents page: without the review, plans go on as drafted; without revisions, the Critic Agent only reports. The review never blocks planning: if the Critic Agent is unavailable, the rule checks still run and the review says so. A review adds two LLM calls, plus one per revised epic (at most six), so planning takes a little longer.

## Reports tab

The Reports tab measures the plan as the team works through it. Every number comes from `server/src/ai/engine/metrics.js`, which is deterministic and unit-tested. The LLM never computes a number.

- **Work is estimated hours.** Progress, burndown and velocity add up the `estimateHours` of tasks. A task without an estimate counts as one hour, as on the Timeline.
- **Burndown** shows the hours left at the end of each day, for one sprint or the whole project. A task counts from the day it was created, so work added mid-sprint shows as a rise. The ideal line falls from the hours committed on the first day to zero on the last day (the deadline, for the whole project), and stays flat on weekends.
- **Velocity** compares the hours committed to each sprint with the hours finished by the sprint's last day. The average covers finished sprints only.
- **Health** is decided by rules: *off track* when the forecast finish is more than 7 days after the deadline; *at risk* when it is late at all, or when tasks are overdue or have nobody to do them; *on track* otherwise.
- **Status reports** are written by the Reporting Agent (`server/src/ai/agents/reportingAgent.js`) when the manager asks for one. It is given the measured facts and the health, and only writes the wording: headline, summary, highlights, risks and next steps. Each report runs in the project's agent queue, so it appears under Agent runs and in the audit trail. Writing reports needs `LLM_API_KEY`; the charts do not.

## Members tab

The Members tab shows who is on the project, what each person is working on and has next, how loaded they are, and how their work is going. The numbers come from `server/src/ai/engine/members.js`, which is deterministic and unit-tested.

- **Workload** looks two weeks ahead across all of the person's projects, because their capacity is shared. Each open task's remaining hours (counted as the scheduler counts them) are spread over its planned working days, and the hours inside the window are compared with the person's capacity. People are *free* below 25%, *have capacity* up to 70%, are *busy* up to 100%, and *overloaded* above that.
- **Delivery** is measured by pace, not due dates, because the Orchestrator reschedules open tasks every hour. Pace compares the weekday time from starting a task (moving it to In Progress) to finishing it with the time its estimate needs at the person's daily capacity. A person is *strong* within 1× the estimate, *steady* up to 1.5×, and *needs support* above 1.5×, or when a task has been in progress for more than twice its estimate (and at least three working days). Pace is judged once someone has finished three tasks with a recorded start. Tasks moved through In Progress to Done within 15 minutes are left out, because the board was updated afterwards.
- **By role** groups tasks by the role they need, with the people who hold it and the tasks nobody can take.

## Deploying (Vercel + Render)

The frontend runs on Vercel and the API on Render. `client/vercel.json` makes Vercel forward every `/api/*` request to the Render service. The browser then only ever talks to the Vercel domain, so the login cookie is first-party and works in every browser. The same file also serves `index.html` for app routes, so refreshing a page like `/projects/123` works.

**Render (server)**

- Root directory: `server`. Build command: `npm install`. Start command: `npm start`.
- Variables: everything from `server/.env.example`, with `NODE_ENV=production` and `CLIENT_URL=https://<your-app>.vercel.app`.
- GitHub: set the OAuth App's callback URL to `https://<your-app>.vercel.app/api/github/callback`. For live updates set `GITHUB_WEBHOOK_URL=https://<your-service>.onrender.com/api/github/webhook`.
- Email: Render's free plan blocks outbound SMTP on ports 25, 465 and 587, so Gmail and Office 365 cannot be reached from it. Use an SMTP provider that also listens on an unblocked port (Brevo or SendGrid on 2525, Resend on 2587), or a paid instance. Until email works, inviting someone shows the invitation link to copy and send yourself; the server log says `Failed to send invite email` with the reason.

**Vercel (client)**

- Root directory: `client` (where `vercel.json` lives). Framework preset: Vite.
- Variables: the four `FIREBASE_*` values. Leave `API_URL` **unset**, so requests go through the `/api` rewrite. Variables are read at build time, so redeploy after changing them.
- If the Render URL changes, update the destination in `client/vercel.json`.
- Firebase console → Authentication → Settings → Authorized domains: add `<your-app>.vercel.app`.

Calling Render directly by setting `API_URL` also works for CORS, but browsers treat `vercel.app` and `onrender.com` as different sites. They then refuse the login cookie, so sign-in does not stick.

## Available Scripts

### Client

```bash
npm run dev      # Start the Vite development server
npm run build    # Create a production build
npm run lint     # Run ESLint
npm run preview  # Preview the production build
```

### Server

```bash
npm run dev      # Start the API with Node watch mode
npm start        # Start the API
npm test         # Run the engine, plan review, metrics, members and GitHub helper tests
```

## Core API Areas

- `/api/auth` — Registration, login, logout, Google login, and current-user lookup.
- `/api/projects` — Project CRUD, BRD upload/download, and tab configuration.
- `/api/team` — Team membership and role management.
- `/api/invites` — Team invitation lookup and acceptance.
- `/api/projects/:id/ai` — Planning, orchestration, approvals, audit, and work-item operations.
- `/api/projects/:id/development` — Linked repositories, synced branches, commits and pull requests, sync and settings.
- `/api/projects/:id/reports` — Progress, burndown and velocity (`GET`), and status reports from the Reporting Agent (`POST /reports/status`).
- `/api/projects/:id/members` — Each member's tasks, workload, and delivery, plus tasks by role and tasks without an owner.
- `/api/billing` — The plans (`GET /billing/plans`, public), the account's plan, usage and invoices (`GET`), and demo checkout, cancel and resume (`POST /billing/checkout`, `/cancel`, `/resume`).
- `/api/agents` — Every agent's configuration and 30-day activity (`GET`), and agent settings for one or more projects (`PUT /agents/settings`).
- `/api/github` — GitHub connection (OAuth or token), repository list, and the webhook receiver.
- `/api/health` — Basic server health check.

## Testing

Run the server test suite from the server directory:

```bash
cd server
npm test
```

The tests cover dependency blocking, status rollups, scheduling, team assignment, sprint capacity, deadline risk, task-key matching in git, branch naming, token encryption, and webhook signatures.

## Development Notes

- In development, Vite proxies `/api` requests to the Express server (`API_PROXY_TARGET`, port `5000` by default).
- To serve the API from a separate address, set `API_URL` in the client, set `CLIENT_URL` on the server to the app's URL (CORS), and set `GITHUB_CALLBACK_URL` to `<api url>/api/github/callback`.
- Authentication uses an HTTP-only session cookie.
- The server requires `MONGO_URI`, `JWT_SECRET`, and `FIREBASE_PROJECT_ID` at startup.
- Email delivery is optional; without SMTP settings, invitation links are logged in the server console and shown to the manager. Sending gives up after 10 seconds without a connection (30 seconds in all), so an unreachable mail server cannot hold up a request.
- AI features require a compatible LLM provider and valid API configuration.

## License

No license has been specified for this project.

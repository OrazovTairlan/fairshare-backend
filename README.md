# FairShare Backend

Shared expense tracker API. Node.js + Express + TypeScript + PostgreSQL + Redis.

## Quick start (Docker)

```bash
# 1. Clone and enter directory
git clone https://github.com/tairlan-orazov/fairshare.git
cd fairshare

# 2. Copy environment file
cp .env.example .env
# Edit .env — only JWT_SECRET is mandatory.
# Generate a secret:
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"

# 3. Start everything
docker-compose up --build

# API starts at http://localhost:3000
# Health check: GET http://localhost:3000/health
```

Migrations run automatically on startup (`npm run migrate`).

## What runs in Docker

| Service | Port | Notes |
|---|---|---|
| `api` | 3000 | Node.js backend with hot reload |
| `postgres` | 5432 | PostgreSQL 15 |
| `redis` | 6379 | Redis 7 (for Bull queue) |

## Environment variables

See `.env.example` for all variables with descriptions.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `JWT_SECRET` | **Yes** | — | Generate 64-byte hex random string |
| `DATABASE_URL` | Auto | Set by docker-compose | |
| `REDIS_URL` | Auto | Set by docker-compose | |
| `RESEND_API_KEY` | No | — | If empty, emails log to console |
| `FRONTEND_URL` | No | `http://localhost:5173` | CORS origin |

## API endpoints

Base URL: `http://localhost:3000/api/v1`

### Auth
```
POST /auth/register    { email, name, password }  → 201 { user }
POST /auth/login       { email, password }         → 200 { user }
POST /auth/refresh     (uses refresh_token cookie) → 200 { user }
POST /auth/logout                                  → 200 {}
GET  /auth/me                                      → 200 { user }
```

### Groups
```
GET    /groups                            → list user's groups
POST   /groups                            → create group { name, currency }
GET    /groups/:id                        → group detail + members
PATCH  /groups/:id                        → update name/currency (admin)
DELETE /groups/:id                        → archive group (admin)
POST   /groups/:id/invite                 → invite by email (admin) { email }
POST   /groups/invite/:token/accept       → accept invitation (auth)
DELETE /groups/:id/members/:uid           → remove member (admin)
GET    /groups/:id/balances               → balances + suggested payments
GET    /groups/:id/activity               → activity feed (paginated)
```

### Expenses
```
GET    /groups/:id/expenses               → list expenses (paginated)
POST   /groups/:id/expenses               → add expense
GET    /groups/:id/expenses/:eid          → expense detail + splits
PATCH  /groups/:id/expenses/:eid          → update expense (payer only, 30 days)
DELETE /groups/:id/expenses/:eid          → delete expense (payer only, 30 days)
```

### Settlements
```
GET    /groups/:id/settlements            → list settlements (paginated)
POST   /groups/:id/settlements            → record payment { to, amount, note }
DELETE /groups/:id/settlements/:sid       → delete settlement (payer, 7 days)
```

## Testing with curl

```bash
# Register
curl -c cookies.txt -X POST http://localhost:3000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","name":"Test User","password":"password123"}'

# Create a group
curl -b cookies.txt -X POST http://localhost:3000/api/v1/groups \
  -H "Content-Type: application/json" \
  -d '{"name":"Apartment 12B","currency":"KZT"}'

# Add expense (replace GROUP_ID)
curl -b cookies.txt -X POST http://localhost:3000/api/v1/groups/GROUP_ID/expenses \
  -H "Content-Type: application/json" \
  -d '{
    "title":"Groceries",
    "amount":9600,
    "category":"food",
    "split":{
      "type":"equal",
      "participants":["YOUR_USER_ID","MEMBER_2_ID","MEMBER_3_ID"]
    }
  }'

# View balances
curl -b cookies.txt http://localhost:3000/api/v1/groups/GROUP_ID/balances
```

## Project structure

```
src/
├── config/         env, db, redis, logger
├── middleware/     auth (JWT), validate (Joi), rateLimit, errorHandler
├── services/       business logic — auth, groups, expenses, balance, settlements
├── workers/        Bull queue setup + email/balance workers
├── controllers/    request parsing → service → HTTP response
├── routes/         Express router definitions
└── types/          TypeScript interfaces
migrations/         Knex migration files (run in order 001–004)
```

## Known issues (MVP)

- Email verification sends a welcome email but does not block login on unverified accounts (intentional — reduces onboarding friction)
- Google OAuth is not implemented in this version
- Load testing at 500 concurrent users not conducted

## Tech stack

| | Technology |
|---|---|
| Runtime | Node.js 20 LTS |
| Language | TypeScript 5 |
| Framework | Express 4 |
| Database | PostgreSQL 15 |
| ORM/Query | Knex.js 3 |
| Queue | Bull 4 + Redis 7 |
| Email | Resend v2 (or console log in dev) |
| Auth | JWT (HS256) + bcrypt cost 12, HTTP-only cookies |
| Validation | Joi 17 |
| Logging | Pino 8 |

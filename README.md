<div align="center">

<img src="public/icon-512.png" alt="Evenly app icon" width="180" />

# Evenly

[![Made with TypeScript](https://img.shields.io/badge/Made%20with-TypeScript-3178C6.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

</div>

Evenly helps roommates, travel buddies, and anyone else who shares costs keep track of who owes what. Each group has a ledger showing who paid, how every expense was split, and each person's balance. The ledger syncs across members' devices when they're online.

If a group spends in more than one currency, members can enter a conversion by hand to reconcile balances. Evenly doesn't handle payments or look up exchange rates.

The current release targets desktop and mobile web. Accounts use Firebase Authentication, the API runs on Cloudflare Workers, and shared financial records are stored in Cloudflare D1. Spaces that were opened before can be used offline, and the server checks any queued changes once the connection returns. Recovery is handled separately, through device recovery copies and owner-authorized restoration.

## Features

- Shared spaces with invitations, membership management, and ownership transfer.
- Expense entry with equal, custom, and subset splits.
- Per-currency balances and manual balance conversions.
- Offline creation, editing, and deletion of expenses, with changes queued durably until you reconnect.
- Email/password sign-in, email verification, and password reset through Firebase.

## Quick start
Use Node 24 and npm. Set up a development Firebase project first; see [setup and deployment](docs/DEPLOYMENT.md).

```
npm ci
test -f .env || cp .env.example .env
# Add the development Firebase public configuration to .env.
npm run build:web
npm run db:local
npm run worker:dev
```

In a second terminal, start the Web app:

```sh
npm run web
```

Open the URL that Expo prints. Email/Password sign-in must be enabled in Firebase, and accounts must verify their email before they can use group features. Local interactive sign-in goes through the configured Firebase project, because the repository doesn't set up an Auth emulator.

## Operations and platform scope

Cloudflare Workers and D1, plus Firebase Authentication Spark, are the current service choices. Low-volume operation targets $0/month, but this is not a permanent free-service guarantee; review [costs and limits](docs/COSTS.md). Deployment scripts export the selected remote database before applying migrations and deploying. Follow [deployment instructions](docs/DEPLOYMENT.md); do not point development at production data.

## Documentation

- [Architecture, schema and permissions](docs/ARCHITECTURE.md)
- [Costs, quotas and inactivity caveats](docs/COSTS.md)
- [Offline behavior](docs/OFFLINE.md)
- [Backup and restoration](docs/RECOVERY.md)
- [Splitwise migration](docs/MIGRATION.md)
- [Two-user acceptance checklist](docs/ACCEPTANCE.md)
- [Verification record](docs/VERIFICATION.md)

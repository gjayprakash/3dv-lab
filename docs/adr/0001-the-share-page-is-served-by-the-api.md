# 1. The share page is served by the API

Date: 2026-09-28

## Status

Accepted.

## Context

A look shared to WhatsApp should arrive as a card: the render, the venue, the
wedding. The crawlers that draw those cards do not run JavaScript.

The web app is a client-rendered Vite bundle on Vercel. Its config rewrites
every non-API path to `index.html`, so a crawler following any link into the
app reads the landing page's own tags no matter what was shared. Nothing in
the repo renders HTML on a server: there is no `api/` or `functions/`
directory, and `framework` is null with a custom output directory.

So the page had to come from somewhere new. Two candidates.

## Decision

An unauthenticated Nest controller on the existing API, at `/api/s/:token`,
with a Vercel rewrite mapping the short `/s/:token` onto it so the link a
person sends carries the product's own domain.

## Why not a Vercel function

The page needs a venue name, a wedding name, a theme and a render URL, and all
of that is behind the API and the database. A function would have to either
open its own database connection, putting Prisma and the credentials in a
second place, or call a public API endpoint that returns the same data. The
second is the same public route this decision adds, plus a function in front
of it. The first is a second deployment target holding database credentials,
in a repo that currently has one.

Neither buys anything the rewrite does not. A function would be the right
answer if the data lived at the edge, or if the API could not be made public
safely. Neither is true here.

## What this costs

This is the first route in the product that answers without a session. Every
other controller except signing in and the health check is guarded, so the
exception is deliberately its own file with no guard on it, rather than a
decorator hiding among guarded routes. What it can reach is narrow by
construction: one look, found by a random token, returning only the fields the
page prints. There is no list, no incrementing id, and no parameter that
selects a different kind of row.

The second cost is a cold start. The API sleeps on its current hosting, so the
first unfurl after a quiet period may time out in the chat app and draw no
card. A retry works. If that turns out to bite, the fix is a warm instance,
not a different architecture.

## Consequences

- Share links are `/s/<token>` on the app's own domain, in production through
  a rewrite and in development through a dev-server proxy. The proxy pattern
  is anchored: a plain `/s` prefix also matches `/src/main.tsx` and stops the
  dev server serving the app at all.
- The page carries `noindex` rather than being disallowed in `robots.txt`. An
  unfurler that cannot fetch the page draws no card, and some of them honour
  robots rules, so the request has to be allowed and the indexing refused.
- Revoking a share is a column on the row and needs no deploy-time change.

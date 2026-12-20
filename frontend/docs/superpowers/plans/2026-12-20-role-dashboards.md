# CipherBounty role dashboards

One application, three role entry points and a shared wallet session. Keep existing escrows, report keys, local drafts and transaction recovery. Selecting a role expresses intent. The program and connected wallet determine access.

## Implementation checklist

- [x] 1. Show a role chooser from Log in and /login before exposing any wallet connectors. Give Researcher, Customer and Triager their own login URL, wallet prompt and destination. Preserve contextual links and automatic routing through /work for an existing session.
- [x] 2. Add My work to the signed-in header. Offer the researcher dashboard, assigned programs, active invitations, direct links to reports and rewards, and a way to change roles. Preserve guest navigation.
- [x] 3. Build Customer tools for setup, funding, private recommendations, reward allocations, triager management and settings. Open the new customer dashboard from program creation.
- [x] 4. Give Triagers an inbox with filters, a review history, key management and separate queues for ready authorizations and expired consent. Limit nominees to invitation review.
- [x] 5. Group a Researcher's reports by program. Expose action filters, local drafts, rewards, private reputation for V2 and key recovery. Retain report anchors and claim links.
- [x] 6. Use RoleLayout for all three dashboards. Keep desktop navigation visible, use a compact mobile grid and preserve keyboard focus. Use the existing Geist fonts and theme tokens.
- [x] 7. Surface next actions from program state, report status and onchain authorization checks. Suppress totals when their underlying data is missing.
- [x] 8. Provide empty states for unassigned wallets, new programs and empty queues. Include retry paths for the catalog, program reads, encryption setup and browser storage.
- [x] 9. Keep the /workspace and /sponsor bookmarks, including program-specific URLs. Filter the program selector by role. Recheck V2 assignments, isolate wallet changes and retain previously signed approvals after the Customer rename.
- [x] 10. Add tests for routing, separate role logins, session reuse, program switching, assignments, recovery, keyboard navigation, light and dark themes. Record local checks in [the verification notes](../../role-verification.md).

## Design direction

ENERGY 1 / RHYTHM 2 / MOTION 1. Use a neutral work surface, a high-contrast active section, quiet text for wallet metadata, clear distinctions between setup and pending work, and short interaction feedback. Keep the logo and illustration assets already in the project.

## Scope

No public deployment, live wallet writes or changes to escrow contracts. See [local usage](../../web.md) for routes, setup and the login flow.

# HQ office selection fix

Copy `frontend/src/main.jsx` over the same path in your existing
`example-security` checkout, then rebuild and redeploy the frontend using your
existing deployment procedure. No backend rebuild or database migration is
needed for this fix. Leave the existing backend and email encryption in place.

Sign in as an HQ user assigned to Rawcliffe, open Office Admin and check
that Rawcliffe is selected. Select a second office and check that its users
replace the Rawcliffe list. Confirm that an office-only administrator still
inherits their assigned office and that SUPER can still select an office.

The existing backend continues to enforce role and office boundaries.
An HQ user does not gain access to the SUPER administration screen.

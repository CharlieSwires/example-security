# Copyright

Copyright © 2026 Charlie's Tenacity Ltd. All rights reserved.

This is proprietary software. No permission is granted to copy, modify, distribute, sublicense or use this software except under a written licence issued by Charlie's Tenacity Ltd. Third-party components remain subject to their respective licences.

# ExampleSecurity — Optician Hub

ExampleSecurity is a Spring Boot and React reference application for an ophthalmic clinic network. It combines role-based patient and practice workflows with production-style authentication, encrypted clinical fields, shared server-side sessions, audit logging and deployment support.

It is a reference implementation, not a certified clinical product. A real deployment still requires clinical-safety assessment, privacy governance, penetration testing, monitoring and compliance work.

## At a glance

| Area | Implementation |
|---|---|
| Backend | Java 17, Spring Boot 3.3, Spring Security |
| Frontend | React, Vite, Bootstrap 5, Nginx |
| Database | MongoDB or MongoDB Atlas |
| Sessions | Spring Session documents in MongoDB |
| Passwords | Per-user salted PBKDF2-HMAC-SHA256, 600,000 iterations |
| MFA | RFC 6238 TOTP for Authy and compatible apps, plus recovery codes |
| Federated login | Optional Google OAuth 2.0/OpenID Connect for linked users |
| Clinical encryption | AES-256-GCM with deterministic HMAC lookup fields |
| Roles | `PATIENT`, `OFFICE`, `OFFICE_ADMIN`, `HQ`, `SUPER` |
| Deployment | Local Docker Compose and two-node Krystal/Atlas layout |

## Application capabilities

- Patients view their own appointments, clinician and prescription information read-only.
- Office users work with appointments and clinical records for their assigned practice.
- Office administrators manage permitted users and appointments within their practice.
- Office administrators [book and reschedule appointments](#book-or-change-an-appointment) with a clinician from the patient's clinic.
- HQ users manage offices and move patients or clinicians between practices.
- SUPER users administer the system and select an office context.
- A new user created through user administration must belong to an existing office. In **Super admin**, SUPER selects the office in the form. In **Office admin**, a clinic-only administrator inherits their own office, while HQ and SUPER use the active office context.
- SUPER can edit a user's long name, telephone and office. `OFFICE_ADMIN` can edit long name and telephone only for permitted users in its own office.
- Names, telephone numbers, prescriptions and clinical notes are encrypted at rest.
- Current prescriptions and dated historical note prescriptions are retained separately.
- Lists are paginated at 50 records per page.
- Validation is enforced by the backend and reported safely by the frontend.
- Security-sensitive activity can be recorded in the audit collection.

## Role model

| Role | Scope |
|---|---|
| `PATIENT` | Read-only access to the patient's own appointment documents |
| `OFFICE` | Appointment and clinical workflows for the assigned office |
| `OFFICE_ADMIN` | Office workflows plus permitted user administration |
| `HQ` | Cross-office management and office-level transfers |
| `SUPER` | Global administration and selectable office context |

The associated office is read-only for non-SUPER users. **HQ** and **SUPER** can separately select an **active office** for Office admin tasks. This does not change their assigned office. Only SUPER passes the active office selection to the **Office / clinicians** tab, and only SUPER can open **Super admin**.

### Book or change an appointment

1. Open **Office admin**. If you are HQ or SUPER, select the clinic in the active office selector first.
2. Enter the patient username and click **Lookup**. Check the returned patient details and the read-only **Patient's clinic**. The office ID identifies the patient's assigned office; the clinic name is that office's display name, not the clinician's.
3. Set the date, time and appointment type. In **Clinician**, choose a user assigned to the same clinic who holds the **OFFICE** role, then click **Create appointment**. If the list is empty, check the clinician's role and office assignment.
4. To reschedule, choose **Edit** in the appointment list. Keep the recorded clinician or select an eligible replacement.

The backend derives the office from the patient and rechecks the clinician's role and office at save time. Existing appointments keep their recorded labels unless changed; the booking update itself requires no database migration.

## Authentication

### Password and session login

Passwords are posted over HTTPS to the backend. Spring Security verifies the PBKDF2 hash and creates a server-side session. The browser receives a `JSESSIONID` cookie configured as `HttpOnly`, `Secure` in HTTPS environments and with an explicit `SameSite` policy.

React never stores the password and cannot read the `HttpOnly` cookie. State-changing requests use CSRF protection. Login throttling limits repeated failures by account/IP and by IP.

### Authenticator-app MFA

Users can enrol Authy or another RFC 6238-compatible authenticator. For an MFA-enabled user, successful password or Google authentication creates only a five-minute server-side challenge. The authenticated session is established only after a valid TOTP or unused recovery code is supplied.

- Six-digit TOTP with 30-second periods and limited clock tolerance
- Maximum five login verification attempts
- Encrypted TOTP secret
- One-use recovery codes stored only as hashes

TOTP secrets do not expire because of age, and the BST-to-GMT transition does
not change their calculation. If the server and phone clocks agree but every
code fails, Authy may contain an obsolete enrolment secret that no longer
matches the user's encrypted secret; use the documented recovery and
re-enrolment procedure.

See [README-Authy-MFA.md](README-Authy-MFA.md).

### Google sign-in

Google login is optional and disabled by default. It identifies an existing user; it never creates an application user or assigns a role.

The user must first sign in normally, verify an application email and deliberately link a Google account using the same verified email. The application stores Google's immutable OpenID Connect `sub` identifier under a unique sparse index. Google access and refresh tokens are not retained. Application MFA is still required when enabled.

See [README-Google-OAuth-Login.md](README-Google-OAuth-Login.md) for Google Cloud test-user, callback and deployment configuration.

## Security controls

- Spring Security URL and method authorization
- CSRF cookie/header flow
- Shared MongoDB sessions for multiple backend instances
- Session ID rotation after authentication
- Login and password-reset throttling
- General per-client API token-bucket limiting with explicit HTTP 429 responses
- Verified-email and password-reset flows
- Request-size limits and security response headers
- Trusted-proxy handling for forwarded scheme, address, host and port
- Audit events without passwords, secrets, raw tokens or session IDs
- No live endpoint for rotating master encryption material

The separate `example-security-key-rotator` utility performs controlled offline key rotation while the application is prevented from writing affected data.

### API rate limiting

Every backend instance applies a per-client token bucket to `/api/**`
requests. The default sustained allowance is 15 requests per second with a
30-request burst. Excess requests receive `HTTP 429 Too Many Requests`, a
`Retry-After: 1` header and a small JSON response. They are also logged as
`API_RATE_LIMITED` events without recording credentials or tokens.

```properties
RATE_LIMIT_ENABLED=true
RATE_LIMIT_REQUESTS_PER_SECOND=15
RATE_LIMIT_BURST_CAPACITY=30
RATE_LIMIT_ALLOWLIST=
```

The limiter is deliberately local to each application node. With two evenly
loaded nodes, the approximate combined sustained allowance is therefore 30
requests per second. This is not a mathematically strict cluster-wide limit:
uneven load-balancer distribution can cause one node to throttle before the
other. Account-aware login throttling remains separate and protects accounts
against attacks distributed across several source addresses.

Only configure `RATE_LIMIT_ALLOWLIST` for a time-bounded, authorised test,
and remove the entry immediately afterwards. Correct client identification
also depends on keeping `TRUSTED_PROXY_REGEX` restricted to the genuine
Krystal load-balancer path.

## Encrypted data

`FieldCryptoService` provides AES-256-GCM field encryption. The passphrase and master salt must be supplied externally and shared by every backend instance accessing the same data.

Encrypted content includes patient names, telephone numbers, prescriptions, note subjects, note bodies and TOTP secrets, as well as current and pending account emails and office contact emails after the email migration. Dates required for sorting may remain clear. Deterministic HMAC values support equality lookup without storing the address in plaintext; they reveal when indexed values match. Pre-migration backups can still contain plaintext email.

Never change `FIELD_CRYPTO_PASSPHRASE` or `FIELD_CRYPTO_MASTER_SALT_B64` after storing data except through the documented rotation procedure.

See [README-Encrypted-Clinical-Fields.md](README-Encrypted-Clinical-Fields.md).

### Encryption review: quantum and AI-enabled threats

**Decision: retain AES-256-GCM for database fields and plan a separate post-quantum transition for public-key cryptography.** The reviewed code (commit `de2ecfa`) derives separate AES and HMAC-SHA256 lookup keys from the configured passphrase and master salt using PBKDF2-HMAC-SHA256 with distinct purpose labels. It does not wrap those keys with RSA.

The local TLS certificate script generates an RSA-2048 key. An earlier production observation showed a 4096-bit RSA leaf certificate at Krystal; that is historical evidence, not a current deployment check. A larger RSA key improves classical security but does not make RSA quantum-resistant. A certificate key is also not evidence of the negotiated TLS key agreement. The [NCSC post-quantum guidance](https://www.ncsc.gov.uk/whitepaper/next-steps-preparing-for-post-quantum-cryptography) supports retaining suitably sized symmetric encryption and migrating vulnerable public-key mechanisms. [ML-KEM](https://csrc.nist.gov/pubs/fips/203/final) establishes keys; it does not replace AES field encryption.

- **Protect the data now.** Use a high-entropy passphrase, keep it out of Git, images, logs and database backups, verify GCM nonce handling, and test restoration and offline key rotation. Check that every rotator version in use covers encrypted email and regenerates the keyed email index.
- **Defend against AI-enabled attacks.** The [NCSC AI threat assessment](https://www.ncsc.gov.uk/sites/default/files/pdfs/publication/impact-ai-cyber-threat-now-2027.pdf) points to accelerated reconnaissance, vulnerability research and social engineering. Prioritise phishing-resistant MFA for privileged users, prompt patching, server-side tests for cross-office access, and alerting. Field encryption does not prevent abuse of an authorised session or compromised backend.
- **Plan TLS migration by connection.** Check browser-to-Krystal, Krystal-to-origin and application-to-Atlas separately, including whether the origin hop is encrypted. Ask providers what hybrid post-quantum key agreement they support and how to verify negotiation. Prioritise links carrying long-lived confidential data that could be captured now and decrypted later. The [UK NCSC planning milestones](https://www.ncsc.gov.uk/guidance/pqc-migration-timelines) are discovery and planning by 2028, priority work by 2031, and completion by 2035; they are not attack forecasts.

## Repository layout

```text
backend/                    Spring Boot API
frontend/                   React/Vite frontend and Nginx configuration
load-balancer/              Nginx configuration used only in replica mode
mongo-init/                 Authenticated local MongoDB bootstrap
infrastructure/             Krystal Terraform and deployment scripts
deployment/krystal/         Krystal deployment support
docker-compose.yml          Default one-frontend/one-backend environment
docker-compose.scaled.yml   Replica mode with the Nginx load-balancer
docker-compose.production.yml
```

## Local Docker setup

Copy the environment example and replace its placeholders:

```bash
cp env.list.example env.list
```

Keep `env.list` out of Git. Supply a MongoDB Atlas SRV connection string,
authenticated external SMTP credentials, a strong bootstrap password, and both
field-encryption values. Generate a 32-byte master salt with:

```bash
openssl rand -base64 32
```

Generate the local certificates with the supplied script, then start the
default single-instance application. The frontend Nginx terminates HTTPS and
proxies the backend; no separate load-balancer container is created:

```bash
./scripts_docker_compose_up.sh
```

To request replicas, pass the backend and frontend counts. Either value above
one automatically selects `docker-compose.scaled.yml` and restores the Nginx
load-balancer container:

```bash
./scripts_docker_compose_up.sh 2 2
```

To remove the Nginx load balancer when bringing down:

```bash
docker compose -f docker-compose.scaled.yml down --remove-orphans
```

| Service | Default local URL |
|---|---|
| Frontend | `https://localhost:5173` |
| Backend | `https://localhost:8080/ExampleSecurity` |

The browser may initially warn about a locally generated certificate.

## Important environment variables

### Database, URLs and bootstrap

```properties
MONGODB_URI=mongodb+srv://example_security_app:URL_ENCODED_PASSWORD@YOUR_CLUSTER.mongodb.net/example_security?retryWrites=true&w=majority
REQUIRE_EXTERNAL_SERVICES=true
INITIAL_SUPER_USERNAME=super
INITIAL_SUPER_PASSWORD=replace-with-a-long-random-password
CORS_ALLOWED_ORIGINS=https://localhost:5173
FRONTEND_BASE_URL=https://localhost:5173
BACKEND_BASE_URL=https://localhost:8080/ExampleSecurity
VITE_API_BASE=https://localhost:8080/ExampleSecurity
```

`VITE_API_BASE` is compiled into the frontend, so rebuild the frontend after changing it.

### Sessions and encryption

```properties
SESSION_COOKIE_SECURE=true
SESSION_COOKIE_SAME_SITE=none
SESSION_COLLECTION_NAME=spring_sessions
SESSION_TIMEOUT=30m
FIELD_CRYPTO_ENABLED=true
FIELD_CRYPTO_PASSPHRASE=replace-with-14-or-more-random-words
FIELD_CRYPTO_MASTER_SALT_B64=replace-with-openssl-output
```

Different local frontend/backend ports normally require `SameSite=none` with HTTPS. Production traffic through one public origin normally uses `SameSite=lax`.

### Optional Google login

```properties
GOOGLE_OAUTH_ENABLED=false
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
```

For local Google testing, create a Web application OAuth client and register exactly:

```text
https://localhost:8080/ExampleSecurity/login/oauth2/code/google
```

Set `GOOGLE_OAUTH_ENABLED=true` only after supplying both credentials. Blank credentials are permitted while it is disabled.

### Mail

Mailpit is not included. Configure Gmail SMTP or another external provider using
`MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM`,
`MAIL_SMTP_AUTH=true` and `MAIL_SMTP_STARTTLS=true`. Compose enables strict
startup validation and refuses local/placeholder external-service settings.

See [README-MongoDB-Authentication.md](README-MongoDB-Authentication.md) for
the Atlas user and network-access checklist.

## Selected API access rules

All paths are beneath `/ExampleSecurity` through the backend context path.

| Endpoint | Access |
|---|---|
| `GET /api/csrf` | Public |
| `POST /api/login` | Public |
| `POST /api/login/mfa` | Public while a challenge exists |
| `POST /api/logout` | Session logout flow |
| `GET /api/me` | Authenticated |
| `GET /api/oauth/google/config` | Public |
| `GET /api/oauth/google/login` | Public when Google is enabled |
| `GET /api/oauth/google/status` | Authenticated |
| `POST /api/oauth/google/link` | Authenticated and CSRF-protected |
| `DELETE /api/oauth/google/link` | Authenticated and CSRF-protected |
| `/api/office/**` | `OFFICE`, `OFFICE_ADMIN`, `HQ`, `SUPER` |
| `/api/office-admin/**` | `OFFICE_ADMIN`, `HQ`, `SUPER` |
| `/api/hq/**` | `HQ`, `SUPER` |
| `/api/admin/**` | `SUPER` |

Controller and service checks further restrict users to permitted patient and office data.

### User administration rules

Existing databases must complete the [offline email encryption migration](README-Email-Encryption-Migration.md)
before the updated backend is started.

PATIENT, OFFICE, OFFICE_ADMIN and SUPER users can use **My profile** to edit their own long name and
telephone and request a new email. The current email stays active until the
user clicks the verification link sent to the new address. These controls do
not change roles, office assignments or historical appointment records.

| Operation | Office admin tab | Super admin tab (SUPER only) |
|---|---|---|
| Create user | Assigned office for clinic-only admins; active office for HQ and SUPER | An existing office must be selected |
| Edit long name and telephone | Permitted users within the relevant office | Any user |
| Change office | Not permitted | Permitted; target office must exist |
| Assign roles | `PATIENT`, `OFFICE`, `OFFICE_ADMIN` only | Any application role |

Office selection is enforced by the backend, not only by the React form. The
SUPER profile update endpoint is `PUT /api/admin/users/{username}/profile`.
The office-admin contact update endpoint is
`PUT /api/office-admin/users/{username}/contact`; it verifies both the target
user's office and manageable roles before writing encrypted name or telephone
fields.

## Testing and builds

```bash
cd backend
mvn test
mvn package
```

```bash
cd frontend
npm ci
npm run build
```

For a full Docker rebuild:

```bash
docker compose down
docker compose up --build
```

## Measured performance and throttling

These short tests were run through the public HTTPS endpoint and Krystal load
balancer against `GET /ExampleSecurity/api/csrf`, with two healthy
application nodes and no test credentials.

| Configured cap | Actual throughput | Requests | Successful | HTTP 429 | Other/transport failures | p95 |
|---:|---:|---:|---:|---:|---:|---:|
| 20 req/s | 15.83 req/s | 1,222 | 1,222 | 0 | 0 | 35 ms |
| 40 req/s | 32.77 req/s | 2,358 | 1,863 | 495 | 0 | 22 ms |

The 40-request/second run produced a controlled throttling rate of approximately
21%. Accepted requests remained responsive and there were no `5xx` responses
or transport failures. This demonstrates that the limiter sheds excess traffic
cleanly for this endpoint and test shape; it is not proof of volumetric DDoS
protection or a certified capacity limit.

Earlier authenticated `GET /api/me` testing found that one application node
could carry the tested 25-user workload with no failures and p95 near 100 ms.
The second node is therefore primarily an availability and maintenance control
at the current workload, rather than a demonstrated performance requirement.

For a resilience check, run controlled excess traffic from one public IP while
a friendly probe uses another public IP (for example a phone hotspot). Confirm
that the friendly client remains responsive, the load generator receives
`429` responses, and monitoring shows no `5xx`, transport failures or stale
healthy-node data. Two laptops behind the same home router normally share one
public IPv4 address and do not provide this separation.

See [RUNBOOK-Rate-Limiting-And-DDoS-Test.md](RUNBOOK-Rate-Limiting-And-DDoS-Test.md)
for the authorised test procedure, interpretation and emergency stop criteria.

### Mixed load with an independent user on 5G

On 5 December 2026, one public IP generated unauthenticated GET requests to `/ExampleSecurity/api/csrf` through the Krystal load balancer. An Office Admin independently used the application from a different public IP in Melbourne, Australia, over a 5G hotspot.

The load tester was configured for 50 virtual users, a 10-second ramp, a 40-request/s cap, zero think time and a 300-second duration. The run was manually stopped after **3 min 35 sec** (20:56:01 to 20:59:36 GMT); it did not run for the configured five minutes.

| Load generator metric | Result |
|---|---:|
| Requests | 8,144 |
| Successful responses | 6,480 |
| HTTP 429 (intentional throttling) | 1,663 (20.4%) |
| Other HTTP failures | 0 |
| Transport failures | 1 |
| Probe latency (mean / p95 / p99 / max) | 16 / 20 / 60 / 247 ms |

The dashboard reported **28.28 req/s**. Dividing the attempt count by the 215-second log window gives about **37.9 attempted requests/s**. The dashboard’s measurement window was not verified; the two figures should not be treated as interchangeable. The latency figures describe the GET probe, not the Melbourne user’s workflows.

**Audit evidence.** During the logged load window, the Office Admin audit excerpt records four successful account creations, three deletions, five role changes and two contact updates. The 20:59:39 deletion happened after the stop and is excluded from those counts. Further successful audit entries followed the stop. The user reported a barely noticeable dip when creating accounts, which was still perceptible after the load stopped. The audit timestamps show when actions were recorded, not how long each took. No timed baseline or recovery interval was recorded.

**Conclusion.** In this run, the limiter rejected excess requests from one source while a separate user could still complete authenticated administrative writes over a long-distance mobile connection. That is useful evidence of continued usability under this specific load, not a capacity claim about 50 concurrent staff users or proof of distributed denial-of-service protection. The next check is to time the same administrative workflows before, during and after a repeat run and reconcile throughput against the raw export.


## Production deployment

The production design uses two application nodes behind the Krystal load balancer with MongoDB Atlas providing the application database and shared sessions. Every backend node must use the same MongoDB connection, encryption material, session collection, OAuth credentials and externally visible URLs.

The proxy must preserve `Host`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `X-Forwarded-For` and `X-Forwarded-Port`; this is required for OAuth callback generation and accurate auditing.

See [README-Krystal-HA-Production-Deployment.md](README-Krystal-HA-Production-Deployment.md) and [infrastructure/README.md](infrastructure/README.md).

## External monitoring and SMS alerts

The optional `monitoring-desktop` module is a Java 17 Swing application intended for a separate, usually-on laptop. It checks the public health URL and response time, TLS expiry, MongoDB reachability, and operational JVM/container values from every backend instance observed through the load balancer. It can send transition and recovery alerts through Twilio without storing credentials in source code.

Enable the protected endpoint only after setting a high-entropy `MONITORING_API_KEY` on both nodes, with a unique `MONITORING_INSTANCE_ID` per node. The monitor is read-only and does not perform automatic remediation.

See [RUNBOOK-Monitoring-And-Alerts.md](RUNBOOK-Monitoring-And-Alerts.md) for installation, Twilio setup, Atlas Free alert limits, security controls and fault-response procedures.

## Operational cautions

- Never commit `env.list`, private keys, keystores or Google client secrets.
- Back up Atlas and test restoration rather than relying only on successful jobs.
- Protect encryption recovery material separately from database backups.
- Keep SUPER, SMTP and MongoDB credentials independent.
- Review audit records and throttling operationally.
- Run dependency, container and application security scanning before production.
- Treat clinical and identifying data as sensitive even when encrypted.

## Detailed documentation

- [Google OAuth login](README-Google-OAuth-Login.md)
- [Authy-compatible MFA](README-Authy-MFA.md)
- [Session cookie and CSRF design](README-Session-Cookie-CSRF.md)
- [Encrypted clinical fields](README-Encrypted-Clinical-Fields.md)
- [Production hardening](README-Production-Hardening.md)
- [Security hardening fixes](README-Security-Hardening-Fixes.md)
- [Security hardening round 2](README-Security-Hardening-Round-2.md)
- [Load-balanced sessions](README-Load-Balanced-Sessions.md)
- [Krystal high-availability deployment](README-Krystal-HA-Production-Deployment.md)
- [Monitoring and Twilio alert runbook](RUNBOOK-Monitoring-And-Alerts.md)
- [Rate limiting and DDoS-resilience testing](RUNBOOK-Rate-Limiting-And-DDoS-Test.md)
- [Patient portal appointments](README-Patient-Portal-Appointments.md)
- [Current appointment booking and clinician selection](#book-or-change-an-appointment)
- [HQ offices and SUPER context](README-HQ-Offices-And-Super-Context.md)

## Licence and suitability

Add the intended licence before distributing the project. Secure production operation also depends on infrastructure, secrets management, monitoring, maintenance and organizational controls outside the source code.

# Login Screens

<img src="images/Screenshot 2026-09-09 213019.png" alt="Login screen initial with password and OAuth2" width="900"/>
<img src="images/Screenshot 2026-09-09 213103.png" alt="Login screen Authy MFA" width="900"/>


# Patient screen

<img src="images/Screenshot 2026-12-12 215017.png" alt="Patient" width="900"/>

# Office screen

<img src="images/Screenshot 2026-12-11 195540.png" alt="Office" width="900"/>

# Office Admin Screen

<img src="images/Screenshot 2026-12-12 214032.png" alt="Office Admin 1" width="900"/>
<img src="images/Screenshot 2026-12-11 195734.png" alt="Office Admin 2" width="900"/>

# HQ Screen

<img src="images/Screenshot 2026-12-11 195814.png" alt="HQ" width="900"/>

# Super Screen

<img src="images/Screenshot 2026-12-11 195908.png" alt="Super 1" width="900"/>
<img src="images/Screenshot 2026-12-11 195949.png" alt="Super 2" width="900"/>



# Setup guide: keys, the enclave, and Google sign-in

**Never paste a secret into a chat, an issue, a commit or a website form other than the ones named here.**
Secrets go in exactly two places: the AWS Secrets Manager secret (read by the enclave) and the runner's
variables on Railway. Public values (PCRs, enclave URL, Enoki *public* key, Google client ID) are safe to share.

| Value | Secret? | Where it goes |
| --- | --- | --- |
| X API Bearer Token | **Secret** | AWS secret `X_BEARER_TOKEN` and Railway runner `X_BEARER_TOKEN` (live feed) |
| Anthropic API key | **Secret** | AWS secret `ANTHROPIC_API_KEY` only |
| HMAC key (you generate it) | **Secret** | AWS secret `ENCLAVE_HMAC_KEY` and Railway runner `ENCLAVE_HMAC_KEY` (identical) |
| AWS access keys | **Secret** | Only your own machine (`aws configure`) |
| PCRs, enclave URL, Enclave object ID | Public | Admin page / Railway |
| Enoki public API key, Google OAuth client ID | Public | Send to Claude, or `netlify.toml` |

---

## Part 1 · X API Bearer Token

1. Go to **https://console.x.com** and sign in with the X account that will own the app. Accept the Developer
   Agreement and complete your profile. (Docs: https://docs.x.com/x-api/getting-started/getting-access)
2. Click **New App**; give it a name (e.g. "Chek"), a description and the use case: *"Reads public replies to
   giveaway posts to build a verifiable entrant list."*
3. Open the app's **Keys and tokens** and generate the **Bearer Token**. It is shown **once**: copy it straight
   into your password manager.
4. Billing: Chek uses **pay-per-use** (buy credits in the Developer Console; no subscription). Full-archive
   search (`/2/tweets/search/all`), which the enclave uses at close, is available on pay-per-use; recent search
   (the live feed) is open to all developers. Pricing: https://docs.x.com/x-api/getting-started/pricing
   (posts read ≈ $0.005 each).
5. In the Developer Console billing settings, set a **spending limit** (requests stop when it's reached) and,
   if you like, auto-recharge. Start around $50 for Testnet.

## Part 2 · Anthropic API key (AI judge for Judged Draws)

1. Go to **https://platform.claude.com/settings/keys** (console.anthropic.com redirects there).
2. **API keys → Create key**, name it "chek-enclave", copy it into your password manager.
3. Set a **monthly spend limit** for the workspace in the console's limits/billing settings, so a runaway
   giveaway can't surprise you.

## Part 3 · The HMAC key

On your own machine: `openssl rand -hex 32`. This shared secret lets only your runner ask the enclave for
snapshots (and the spike), so nobody else can spend your X or Anthropic credit through it.

## Part 4 · AWS: run the enclave

Mysten's Nautilus guide is the reference: https://github.com/MystenLabs/nautilus/blob/main/UsingNautilus.md
(AWS Nitro Enclaves: https://docs.aws.amazon.com/enclaves/latest/user/getting-started.html).

1. **AWS account + CLI.** Create an IAM user with EC2 and Secrets Manager access, then on your machine
   `aws configure` (or export `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`) and create an EC2
   key pair (`KEY_PAIR`). Outside `us-east-1`, also set `REGION` and `AMI_ID`.
2. **One secret.** In **Secrets Manager** (https://console.aws.amazon.com/secretsmanager/) → *Store a new
   secret* → *Other type of secret* → *Plaintext*, paste:
   ```json
   {"X_BEARER_TOKEN": "…", "ANTHROPIC_API_KEY": "…", "ENCLAVE_HMAC_KEY": "…"}
   ```
   Name it `chek-enclave` and copy its ARN.
3. **Launch** (from a clone of this repository):
   ```sh
   cd enclave/chek-enclave
   export API_ENV_VAR_NAME=CHEK_SECRETS
   sh configure_enclave.sh chek     # "y" to use a secret → "existing" → paste the ARN
   ```
4. **Build and run a release enclave** on the instance (clone the repo there too):
   ```sh
   cd enclave/chek-enclave
   make ENCLAVE_APP=chek            # Testnet. For Mainnet: the image must be built with --features chek,mainnet
   make run                         # never run-debug: debug PCRs are all zeros
   sh expose_enclave.sh             # port 3000
   cat out/nitro.pcrs               # PCR0=… PCR1=… PCR2=…  (public, keep this output)
   ```
   Security group: open port 3000 (the runner on Railway has changing IPs). Every endpoint that spends money
   (`/snapshot`, `/spike`) requires the HMAC; `/get_attestation` and `/health_check` are public by design.
5. **Go/no-go spike** from your machine:
   ```sh
   export ENCLAVE_HMAC_KEY=…        # same value as in the secret
   deploy/spike.sh http://<instance-ip>:3000 <id of any public X post>
   ```
   Every host in `health_check` should be `true`, and the X and Anthropic statuses 200.
6. **Reproducibility (recommended):** run `make ENCLAVE_APP=chek` on a second machine and compare
   `out/nitro.pcrs`. They must match exactly: this is what lets anyone verify the enclave runs this code.

## Part 5 · Put the enclave on-chain (Admin page, your wallet)

Testnet is already published (`deploy/testnet.json`), so there's no CLI step here.

1. Open **https://chek-giveaways.netlify.app/admin** and connect the wallet that holds the admin keys
   (`0x19e2…05ca`). "Admin" appears in the sidebar once it's connected.
2. **01 · Set the enclave's real PCRs:** paste the `out/nitro.pcrs` output → *Update PCRs* → approve in your
   wallet. (Giveaways created before this stay pinned to the placeholder version and refund after 48 h.)
3. **02 · Register the running enclave:** on your machine run
   `curl http://<instance-ip>:3000/get_attestation`, paste the output → *Register enclave* → approve. Sui
   verifies the attestation against AWS's root certificate and your PCRs on-chain. Copy the **Enclave object
   ID** it shows.

## Part 6 · Give the runner its keys (Railway)

1. Open the project: **https://railway.com/project/be802b57-e0f5-469b-8944-4b9fde4d67c8** → service **runner** →
   **Variables** → **New Variable** (docs: https://docs.railway.com/variables).
2. Add:
   | Variable | Value |
   | --- | --- |
   | `X_BEARER_TOKEN` | your X Bearer Token (turns on the live activity feed) |
   | `ENCLAVE_HMAC_KEY` | the same HMAC key as in the AWS secret |
   | `ENCLAVE_URL` | `http://<instance-ip>:3000` |
   | `ENCLAVE_ID` | the Enclave object ID from Part 5 |
3. For the two secrets, use the **⋮** menu → **Seal** (sealed values can't be read back, even by you).
4. Railway stages the changes: click **Deploy** to apply them.
5. Tell Claude it's done. Checks: https://runner-production-7a6a3ecb.up.railway.app/status should show
   `"liveFeed": true` and your enclave ID; then a small real giveaway end to end.

---

## Google sign-in (optional): Enoki + Google OAuth

Lets people without a Sui wallet sign in with Google (zkLogin). Both values you'll end up with are **public**.

### A · Google OAuth client ID

1. **https://console.cloud.google.com** → create (or pick) a project, e.g. "Chek".
2. **APIs & Services → OAuth consent screen**: user type *External*; app name "Chek"; support email; add
   the scopes `openid` and `email` (nothing sensitive). Publish the app when you're ready for everyone
   (while in "Testing", only listed test users can sign in).
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → application type **Web
   application**, name "Chek web".
4. **Authorized JavaScript origins:** `https://chek-giveaways.netlify.app` (and `http://localhost:5173` for
   local development).
5. **Authorized redirect URIs:** `https://chek-giveaways.netlify.app/` (with the trailing slash; and
   `http://localhost:5173/`). Chek always sends Google back to the site root, so this one address covers every
   page.
6. **Create**, then copy the **Client ID** (`…apps.googleusercontent.com`). You don't need the client secret.

### B · Enoki public API key

1. **https://portal.enoki.mystenlabs.com** → sign in → create an app ("Chek"). Docs: https://docs.enoki.mystenlabs.com
2. **API keys → create a *Public* key**, enable **zkLogin**, and select the **Testnet** network (add **Mainnet**
   later). If the portal asks for allowed origins/domains, add `https://chek-giveaways.netlify.app`.
3. **Auth providers → Google** → paste the Google Client ID from A.
4. Copy the **public API key** (it starts with `enoki_public_`). Never use a *private* Enoki key in a website.

### C · Switch it on

Send Claude the Enoki public key and the Google Client ID (both public). They go into `netlify.toml` as
`VITE_ENOKI_API_KEY` and `VITE_GOOGLE_CLIENT_ID`; after a redeploy, **"Sign in with Google"** appears in the
wallet dialog.

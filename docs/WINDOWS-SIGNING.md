# Removing the "Windows protected your PC" warning

New Horizon's Windows build signs the installer automatically once these six GitHub secrets exist.
Signing uses Microsoft's **Azure Artifact Signing** (formerly Trusted Signing).

**Before you start**
- It needs a **paid (pay-as-you-go) Azure subscription**. Free, trial and sponsored subscriptions
  are not supported. The Basic plan is $9.99/month for up to 5,000 signatures.
- Individual developers must be in the **US or Canada**. Have a government photo ID ready for the
  identity check (photo of the ID plus a selfie).

## 1. Azure portal (portal.azure.com)

1. Create an Azure account and choose **Pay-As-You-Go**.
2. Subscriptions → your subscription → **Resource providers** → register `Microsoft.CodeSigning`.
3. Search **Artifact Signing** → **Create**: pick a resource group, a name (this is the
   *account name*), a region, and the **Basic** plan. When it's created, copy its **Account URI**
   (for example `https://eus.codesigning.azure.net`). This is the *endpoint*.
4. In the new account: **Access control (IAM)** → add the role **Identity Verifier** to yourself.
5. **Identity validation** → New → **Individual** → follow the ID + selfie steps. Wait until it
   says *Completed* (minutes to a few days).
6. **Certificate profiles** → Create → **Public Trust**, pick your validated identity, name it
   (this is the *profile name*).

## 2. A login for GitHub to sign with

1. Search **App registrations** → New registration → name it `legendai-github` → Register.
   Copy the **Application (client) ID** and **Directory (tenant) ID**.
2. In it: **Certificates & secrets** → New client secret → copy the secret **Value** right away.
3. Back in your Artifact Signing account → **Access control (IAM)** → add the role
   **Certificate Profile Signer** to `legendai-github`.

## 3. GitHub secrets

In github.com/SkiSmartLens/legendAI → Settings → Secrets and variables → Actions → New repository
secret, add:

| Secret | Value |
| --- | --- |
| `AZURE_TENANT_ID` | Directory (tenant) ID |
| `AZURE_CLIENT_ID` | Application (client) ID |
| `AZURE_CLIENT_SECRET` | the client secret Value |
| `AZURE_SIGNING_ENDPOINT` | the Account URI, e.g. `https://eus.codesigning.azure.net` |
| `AZURE_SIGNING_ACCOUNT` | the Artifact Signing account name |
| `AZURE_SIGNING_PROFILE` | the certificate profile name |

Never paste these values into a chat, an issue or a file in the repository.

## 4. Release

Bump the version (package.json, src-tauri/Cargo.toml, src-tauri/tauri.conf.json) and push to
main. The Windows build log then shows the installer being signed. A brand-new certificate can
still show a milder SmartScreen notice for the first downloads while it builds reputation.

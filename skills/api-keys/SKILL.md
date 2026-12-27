---
name: api-keys
description: Give one command the API key it needs (OpenAI, Google Gemini, fal.ai, any provider) without reading a .env file or showing the key. Use when a script needs an API key, a key is missing or rejected, or the user asks where to store or how to set up API keys for a Mac or a Claude cloud session.
license: Apache-2.0
metadata:
  status: experimental
  experimental_reason: Tried on one Mac with a made-up key; no real use yet
---

# API Keys

A key goes to the one command that needs it. It stays out of files, chat, and every other program's environment.

Run commands through `scripts/with-keys`, relative to this skill's directory:

```bash
scripts/with-keys run OPENAI_API_KEY GEMINI_API_KEY -- ./compare.py photo.jpg
```

The same line works in both places:

- **On a Mac**, it reads the key from the login Keychain.
- **In a Claude cloud session**, it passes a placeholder. The real key is a [network secret](https://code.claude.com/docs/en/cloud-environments#add-network-secrets) on the cloud environment, and the proxy adds it to requests for that host.

## When a key is missing

Entering a key is the user's step, in their own terminal or in the environment's settings. Never ask for a key in chat, and don't open a `.env` file to find one.

On a Mac, check first, then give the user the command to run, with this skill's full path:

```bash
scripts/with-keys check OPENAI_API_KEY                    # saved or not, never the value
scripts/with-keys set OPENAI_API_KEY                      # asks for the key without showing it
scripts/with-keys import ~/.env OPENAI_API_KEY FAL_KEY    # copies keys they already have
```

Each Mac has its own copy.

In a cloud session, the user adds the secret under the environment's **Network secrets**. Each environment needs its own:

| Provider | Variable | Allowed website | Header name | Prefix |
|----------|----------|-----------------|-------------|--------|
| OpenAI | `OPENAI_API_KEY` | `api.openai.com` | `Authorization` | `Bearer` |
| Google Gemini | `GEMINI_API_KEY` or `GOOGLE_API_KEY` | `generativelanguage.googleapis.com` | `x-goog-api-key` | none |

For another provider, take the host and header from its API reference. A blocked host or a rejected key there means the secret is missing or wrong; the placeholder is expected.

## Limits

- Any program running as the user can ask the Keychain for a saved key, just as it could read a `.env` file. Use a separate key per place with a spending limit, so one can be cancelled alone.
- A locked Keychain refuses. That happens over SSH, or before anyone has signed in at the Mac.
- Claude Code's command sandbox stops `import` from saving a key, another reason that step is the user's.
- A cloud session can use a network secret freely, so the spending limit matters there too.

Run `scripts/with-keys --help` for the rest.

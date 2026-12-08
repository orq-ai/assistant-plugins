# Installing the orq CLI

Companion to [`../SKILL.md`](../SKILL.md) Phase 1. Verified against orq CLI
5.1.0 and the live `install.sh` on 2026-08-31; flags confirmed by running the
installer's own `--help`.

Check before installing — it is usually already present:

```sh
orq version -o json     # {"api_version":"4.14.3","cli":"5.1.0","install_method":"npm"}
```

## Installing

**npm is the recommended route, and the only one for Windows.** It needs
Node.js ≥ 14 and fetches the matching native binary for the platform:

```sh
npm install -g @orq-ai/cli
```

The `curl | sh` installer drops a raw binary at `~/.orq/bin/orq`, verifying it
against the release's published `.sha256`:

```sh
curl -fsSL https://cli.orq.ai/install.sh | sh
```

`https://cli.orq.ai/install.sh` is the canonical URL — verified, it redirects to
`raw.githubusercontent.com/orq-ai/orq-cli/main/install.sh` and is byte-identical
(same SHA-256). Prefer the short one; it is what upstream documents.

**Two defaults matter if you are not a human at a terminal.** Left alone, the
installer *asks to edit your shell profile* and then *runs `orq setup`*, which
starts an interactive OAuth login and offers to rewire the coding agents on the
machine. For an unattended install, decline both:

```sh
curl -fsSL https://cli.orq.ai/install.sh | sh -s -- --no-modify-path --no-setup
```

Flags go after `-s --`. Verified against the live installer's `--help`:

| Flag | Effect |
|---|---|
| `--version <v>` | Pin a release (`v5.1.3`). Default: latest |
| `--channel <c>` | `stable` (default) or `rc`, the pre-release line |
| `--install-dir <dir>` | Default `$HOME/.orq/bin`; must be writable by the current user |
| `--no-modify-path` | Do not touch the shell profile |
| `--no-setup` | Do not run `orq setup` afterwards |
| `--help` | Print this and exit 0 |

`ORQ_CLI_VERSION`, `ORQ_CLI_CHANNEL` and `ORQ_CLI_INSTALL_DIR` are the env-var
equivalents; a flag wins when both are given. `--channel` together with
`--version` is an error, but an *exported* `ORQ_CLI_CHANNEL` is treated as
ambient config and ignored rather than rejected when `--version` pins a release
— that is the combination `orq update` itself passes.

A checksum **mismatch** aborts the install, as does any failure to fetch the
checksum other than a 404. Releases published before the checksum assets existed
skip verification with a notice — so "no verification" is visible, not silent.

Two other routes, when neither of the above fits:

- **Pre-built binary** from the [Releases page](https://github.com/orq-ai/orq-cli/releases),
  named `orq-<os>-<arch>[.exe]`. Published targets are `darwin-arm64`,
  `darwin-x64`, `linux-arm64`, `linux-x64`, and `win32-x64.exe`, each beside its
  own `.sha256`. Man pages ship as `orq-man-pages.tar.gz`.
- **From source**, needing Go ≥ 1.23:
  `git clone https://github.com/orq-ai/orq-cli.git && cd orq-cli && make build`
  → `./bin/orq`. `orq update` refuses to replace a dev build and says to rebuild.

## After installing: `orq` not found, or the wrong `orq`

The `install.sh` route drops the binary in `~/.orq/bin`, which is often not on
`PATH` — guaranteed not to be if you passed `--no-modify-path`, and only there
after a new shell if you accepted the profile edit. **So a "failed" install is
usually a `PATH` problem.** Check the path before concluding anything:

```sh
~/.orq/bin/orq version -o json          # works? then it installed fine
export PATH="$HOME/.orq/bin:$PATH"     # for this shell
```

The installer brackets its profile edit with `# >>> orq cli >>>` /
`# <<< orq cli <<<` markers, so you can find or remove it by hand.

If `orq` resolves to something that prints Node or oclif stack traces, `which orq`
is pointing at a different tool with the same name. Use the real binary's full
path rather than fighting `PATH`.

Confirm any install with `orq version -o json` and read `install_method` — it
reports `npm`, `installer`, or `unknown`, which tells you which upgrade path
applies and whether `orq update` can act on this binary at all.

Upgrading is under [Upgrading](#upgrading) below — `orq update`, and the npm
4.x → 5.x hop that `npm update -g` will not make.

## Version checks, upgrading and a missing binary

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.**

Check first — it is usually already there:

```sh
orq version -o json     # {"api_version":"4.14.20","cli":"8.6.9","install_method":"npm"}
orq --version          # "orq version 8.6.9" then a second line: "built against orq API 4.14.20"
```

**Check the major before you trust anything below.** A globally installed `orq` is often not the newest: while this section was probed, the global binary was 8.4.1 and npm's latest was 9.0.0. To probe a specific release without touching the global install, put it in a scratch directory and call it by path: `npm i @orq-ai/cli@8.6.9` there, then `./node_modules/.bin/orq`.

**Read `orq version`, not `orq --version`, in a script.** The CLI's semver was decoupled from the orq API's at 5.0.0, so the two numbers move independently and only `orq version -o json` reports both plus how the binary was installed (`npm`, `installer`, `unknown`). `orq --version` keeps `orq version <semver>` as its *first* line for compatibility but now prints a second line under it, which breaks anything reading the whole output.

**The `--version` flag takes no format.** Re-verified on 12.17.2: `orq --version -o json` fails with `Error: unknown command "json" for "orq"` (a bad invocation, see [Exit codes](../SKILL.md#exit-codes)) with nothing on stdout, because `-o`'s value lands in subcommand position. Only the `version` **subcommand** serializes — `orq version -o json`. A script that pipes the flag's output into `jq` gets a parse error, not JSON.

### Installing

**npm is the recommended route, and the only one for Windows** (needs Node ≥ 14):

```sh
npm install -g @orq-ai/cli
```

Or the raw-binary installer, which writes `~/.orq/bin/orq` and checksum-verifies it. **Its two defaults matter off a terminal:** left alone it offers to edit your shell profile and then runs `orq setup`, an interactive OAuth login that also rewires this machine's coding agents. Unattended, decline both:

```sh
curl -fsSL https://cli.orq.ai/install.sh | sh                              # interactive
curl -fsSL https://cli.orq.ai/install.sh | sh -s -- --no-modify-path --no-setup   # unattended
```

Then confirm, and read `install_method` to learn which upgrade path applies:

```sh
orq version -o json          # or ~/.orq/bin/orq version -o json if PATH is not set up
```

See [Installing](#installing) at the top of this file for the installer's full flag and env-var set, the pinning and `rc`-channel options, checksum behaviour, pre-built binaries and building from source, and the `PATH` markers to undo.

### Upgrading

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.** `orq update --check` reports and changes nothing; with `-o json` it returns `{current, install_method, latest, update_available}` (`install_method` was `npm`). Plain `orq update` replaces the binary and was not run. Every command also prints an `Update available: 8.6.9 -> 9.0.0` notice on stderr when one exists.

To upgrade an existing install, use `orq update` — it resolves the latest release, reuses the install method the binary arrived through, verifies the published `.sha256`, and swaps atomically. `orq update --check -o json` reports and changes nothing. On 5.1.0 it printed `current`, `install_method`, `latest` and `update_available`; read the keys off a real run rather than trusting that list.

**A machine still on `4.x` will not upgrade itself.** `npm update -g` treats a global install as pinned to a caret range of the installed version, so a `4.x` box reports itself up to date forever and never crosses into `5.x`. That one hop needs an explicit `npm install -g @orq-ai/cli@latest`. `orq update` and `install.sh` are unaffected — both install an exact resolved version.

### If `orq` is not found, or is the wrong `orq`

A "failed" `install.sh` is usually `~/.orq/bin` not being on `PATH` — run `~/.orq/bin/orq version -o json` before concluding anything. If `orq` resolves to something printing Node or oclif stack traces, `which orq` is finding a different tool of the same name; use the real binary's full path rather than fighting `PATH`. Details and the profile markers to undo are in [Installing](#installing) at the top of this file.

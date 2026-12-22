# Release launcher core

This directory is the canonical implementation of the fork's tiny launcher.
The release package (`freebuff/cli/release`) keeps a small `index.js` that
supplies product-specific configuration to `createLauncher()`.

The launcher **never downloads or checks for updates**. Updates are installed
by re-running the fork installer (`install.sh` at the repository root), which
only uses `randomuser21-lab/freebuff-minimal` release assets or builds the fork
from source. There is no npm registry lookup, no codebuff.com download, and no
background replacement of the running binary.

If no binary is installed, the launcher prints the fork's `curl` installer
command and exits.

The npm package must remain standalone, so its `prepack` script copies
`launcher.js` into the package directory. `postpack` removes that generated,
gitignored file again. No lifecycle scripts run when users install or uninstall
the package.

When changing launcher behavior, edit this directory and test the package
assembly with:

```bash
npm pack ./freebuff/cli/release --dry-run
```

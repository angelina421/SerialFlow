# Code signing policy

SerialFlow v0.1.0 is unsigned. Check the installer against the SHA-256 value on its [release page](https://github.com/angelina421/SerialFlow/releases/tag/v0.1.0). A matching hash verifies the file against that release, but does not authenticate a publisher.

SerialFlow is seeking support from the SignPath Foundation. The following credit applies only to future releases signed through the program, subject to acceptance.

> Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## Responsibilities

[@angelina421](https://github.com/angelina421) is the sole maintainer, committer, reviewer and signing approver. The maintainer reviews external contributions, including changes to dependencies, build scripts and CI. Repository and signing access require multi-factor authentication.

Only SerialFlow binaries built from this public repository by the [Windows workflow](https://github.com/angelina421/SerialFlow/actions/workflows/windows.yml) are eligible for signing. The approver checks the source revision, build results, product name and version before manually approving each signing request. A successful build alone cannot authorize signing.

## Privacy policy

SerialFlow stores settings and plugin presets locally. It has no built-in analytics or automatic log uploads. This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

Opening a network connection or running a workflow can send data to endpoints you select. Check destinations before starting automatic transmission. If WebView2 is missing, the installer downloads it from Microsoft. The WebView2 runtime and its updates are subject to the [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement).

## Uninstall

Open **Windows Settings → Apps → Installed apps**, find **SerialFlow**, and select **Uninstall**. Remove any exported logs or recordings separately if you no longer need them.

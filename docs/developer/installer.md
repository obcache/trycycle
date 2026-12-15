# Windows Installer

The default is a per-user x64 installer: WizardStyle=modern dark and
PrivilegesRequired=lowest, installed below the user's local application data.
Require Inno Setup 6.6+; older compilers fail explicitly instead of losing dark styling.

Provide the approved logo at assets/brand/logo.png. Run npm run package:assets to
generate a multi-resolution app.ico (16, 24, 32, 48, 64, 128, 256), square
WizardSmallImage files at 58, 77, 97, 116, 124, 143 and 159 pixels, and large
wizard images from 164x314 through 534x1022. The large panel contains the logo,
application name and tagline. Sharp handles resizing and text layout. The actual
Inno directive for the large image is WizardImageFile, not WizardLargeImageFile.

Implement npm run build to produce the complete x64 runtime at dist/app (or adjust
payloadDir in installer/installer.config.json). Align appExecutable with the real
packaged binary. Keep server components separate in client/server applications;
this installer distributes the desktop client only. Set INNO_SETUP_COMPILER if
ISCC.exe is not installed at a standard location. npm run package builds the runtime,
regenerates the assets, synchronizes versions and compiles the installer into:

dist/installer/trycycle-major.minor.patch-win64.exe

Review display name/tagline and metadata in installer/installer.config.json when
branding changes. Use a stable AppId across upgrades. Signing and any privileged
service requirements must be documented explicitly if the application later needs them.

References: https://jrsoftware.org/ishelp/topic_setup_wizardstyle.htm,
https://jrsoftware.org/ishelp/topic_setup_wizardsmallimagefile.htm,
https://jrsoftware.org/ishelp/topic_setup_wizardimagefile.htm,
https://jrsoftware.org/ishelp/topic_setup_setupiconfile.htm.

# GNOME Shell extension: freeze the screen, recognise its text, select & copy it.
#
# GNOME only reloads extension code on re-login, so the build catches what it can
# first: every module is syntax-checked and layout.js is unit-tested (with node).
{
  lib,
  stdenvNoCC,
  glib,
  nodejs,
  ocrHelper, # ../ocr/package.nix
}:

stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "gnome-shell-extension-screen-text";
  version = "1.0";

  src = ./src;

  nativeBuildInputs = [ glib ];
  nativeCheckInputs = [ nodejs ];

  postPatch = ''
    substituteInPlace config.js --replace-fail '@ocrHelper@' '${lib.getExe ocrHelper}'
  '';

  buildPhase = ''
    runHook preBuild
    glib-compile-schemas schemas
    runHook postBuild
  '';

  doCheck = true;
  checkPhase = ''
    runHook preCheck
    # node treats .js as ES modules next to a {"type": "module"} package.json
    mkdir -p $TMPDIR/check
    cp *.js ${./tests}/*.test.js $TMPDIR/check/
    echo '{"type": "module"}' > $TMPDIR/check/package.json
    for f in *.js; do node --check $TMPDIR/check/$f; done
    node --test $TMPDIR/check/*.test.js
    runHook postCheck
  '';

  installPhase = ''
    runHook preInstall
    dir=$out/share/gnome-shell/extensions/${finalAttrs.passthru.extensionUuid}
    mkdir -p $dir
    cp -r . $dir
    runHook postInstall
  '';

  passthru = {
    extensionUuid = "screen-text@zyasserd.github.io";
    inherit ocrHelper;
  };

  meta = {
    description = "Copy any text on screen: a keybinding freezes the screen and makes its text selectable";
    homepage = "https://github.com/zyasserd/GNOME-OCR";
    license = lib.licenses.gpl2Plus;
    platforms = lib.platforms.linux;
  };
})

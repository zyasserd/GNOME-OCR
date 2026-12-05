# `screen-text-ocr`: fast OCR for screenshots (see README.md).
# ~0.6 s for a 1920x1200 screen, where plain `tesseract screen.png` takes 2-30 s.
#
# Try it:  screen-text-ocr --image some-screenshot.png
{
  lib,
  callPackage,
  python3Packages,
  tesseract,
  dejavu_fonts,
  languages ? [ "eng" ],
}:

let
  tesseractWithLanguages = tesseract.override { enableLanguages = languages; };
  tessdata = callPackage ./tessdata.nix {
    inherit languages;
    tesseract = tesseractWithLanguages;
  };
in
python3Packages.buildPythonApplication {
  pname = "screen-text-ocr";
  version = "1.0.0";
  pyproject = true;

  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [ ./pyproject.toml ./README.md ./screen_text_ocr ./tests ];
  };

  build-system = [ python3Packages.setuptools ];
  # opencv-python-headless rather than opencv4: no GUI dependencies
  dependencies = with python3Packages; [
    numpy
    opencv-python-headless
  ];

  makeWrapperArgs = [
    "--prefix" "PATH" ":" (lib.makeBinPath [ tesseractWithLanguages ])
    "--set" "TESSDATA_PREFIX" "${tessdata}"
    "--set-default" "SCREEN_TEXT_LANGUAGES" (lib.concatStringsSep "+" languages)
  ];

  # unit tests, plus an end-to-end run on a rendered fake screen
  nativeCheckInputs = [
    python3Packages.pytestCheckHook
    python3Packages.pillow
    tesseractWithLanguages
  ];
  preCheck = ''
    export TESSDATA_PREFIX=${tessdata}
    export SCREEN_TEXT_LANGUAGES=${lib.concatStringsSep "+" languages}
    export SCREEN_TEXT_TEST_FONT=${dejavu_fonts}/share/fonts/truetype/DejaVuSans.ttf
  '';
  pythonImportsCheck = [ "screen_text_ocr" ];

  passthru = { inherit tessdata; };

  meta = {
    description = "Fast OCR for screenshots: OpenCV finds the text lines, parallel tesseract reads them";
    mainProgram = "screen-text-ocr";
    homepage = "https://github.com/zyasserd/GNOME-OCR";
    license = lib.licenses.gpl2Plus;
    platforms = lib.platforms.linux;
  };
}

# Tesseract models for `languages`, as a TESSDATA_PREFIX directory.
#
# tessdata_fast models where we have them: ~1.5x faster than the default ones and as
# accurate on screen text. Other languages fall back to nixpkgs' default models.
{
  lib,
  runCommand,
  fetchurl,
  tesseract, # built with `languages`
  languages,
}:

let
  fastModels = {
    eng = fetchurl {
      url = "https://github.com/tesseract-ocr/tessdata_fast/raw/4.1.0/eng.traineddata";
      sha256 = "1ckhf515c98ka8dcqfy80scz2hmm5j8w6gv8g5474jbp5ayj4hvx";
    };
  };
  defaultModels = "${tesseract}/share/tessdata";
  model = lang: fastModels.${lang} or "${defaultModels}/${lang}.traineddata";
in
runCommand "screen-text-tessdata" { } ''
  mkdir $out
  ${lib.concatMapStrings (lang: ''
    ln -s ${model lang} $out/${lang}.traineddata
  '') languages}
''

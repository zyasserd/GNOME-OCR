# `programs.screenText` options, shared by the NixOS and Home Manager modules.
{ lib, pkgs, cfg }:

{
  enable = lib.mkEnableOption "Screen Text, a GNOME Shell extension to copy any text on screen";

  keybindings = lib.mkOption {
    type = lib.types.listOf lib.types.str;
    default = [ "<Super>c" ];
    example = [ "<Super><Shift>t" ];
    description = "Keybindings that freeze the screen and start text selection.";
  };

  languages = lib.mkOption {
    type = lib.types.listOf lib.types.str;
    default = [ "eng" ];
    example = [ "eng" "ara" ];
    description = ''
      Tesseract languages to recognise (e.g. "ara", "deu"). Every extra language
      slows the recognition down noticeably.
    '';
  };

  package = lib.mkOption {
    type = lib.types.package;
    default = pkgs.callPackage ../extension/package.nix {
      ocrHelper = pkgs.callPackage ../ocr/package.nix { inherit (cfg) languages; };
    };
    defaultText = lib.literalMD "the extension, with an OCR helper built for `languages`";
    description = "The extension package (its `ocrHelper` passthru is the recogniser).";
  };
}

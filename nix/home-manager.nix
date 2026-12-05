# Home Manager module: installs the extension, enables it and sets its keybinding.
# GNOME on Wayland loads new extensions after logging out and back in.
{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.programs.screenText;
in
{
  options.programs.screenText = import ./options.nix { inherit lib pkgs cfg; };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = cfg.languages != [ ];
        message = "programs.screenText.languages must name at least one tesseract language.";
      }
    ];

    home.packages = [ cfg.package ];
    dconf.settings = {
      # a list: Home Manager merges it with other enabled-extensions definitions
      "org/gnome/shell".enabled-extensions = [ cfg.package.extensionUuid ];
      "org/gnome/shell/extensions/screen-text".show-screen-text = cfg.keybindings;
    };
  };
}

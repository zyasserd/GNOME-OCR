# NixOS module: installs the extension system-wide and enables it by default for
# every user (a system dconf default). A user who has set their own list of enabled
# extensions overrides that default: enable it with
#   gnome-extensions enable screen-text@zyasserd.github.io
# or use the Home Manager module instead.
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
      {
        assertion = config.services.desktopManager.gnome.enable or config.services.xserver.desktopManager.gnome.enable or false;
        message = "programs.screenText is a GNOME Shell extension: it needs GNOME (services.desktopManager.gnome.enable).";
      }
    ];

    environment.systemPackages = [ cfg.package ];
    programs.dconf.profiles.user.databases = [
      {
        settings = {
          "org/gnome/shell".enabled-extensions = [ cfg.package.extensionUuid ];
          "org/gnome/shell/extensions/screen-text".show-screen-text = cfg.keybindings;
        };
      }
    ];
  };
}

{
  description = "Screen Text: copy any text on screen (a GNOME Shell extension with fast local OCR)";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs: rec {
        screen-text-ocr = pkgs.callPackage ./ocr/package.nix { };
        extension = pkgs.callPackage ./extension/package.nix { ocrHelper = screen-text-ocr; };
        default = extension;
      });

      # building the packages runs their tests (pytest, node --test)
      checks = forAllSystems (pkgs: {
        inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) screen-text-ocr extension;
      });

      overlays.default = final: _prev: {
        screen-text-ocr = final.callPackage ./ocr/package.nix { };
        gnome-shell-extension-screen-text = final.callPackage ./extension/package.nix {
          ocrHelper = final.screen-text-ocr;
        };
      };

      homeManagerModules.default = import ./nix/home-manager.nix;
      nixosModules.default = import ./nix/nixos.nix;

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [
            (pkgs.python3.withPackages (ps: [ ps.numpy ps.opencv-python-headless ps.pytest ps.pillow ]))
            pkgs.tesseract
            pkgs.nodejs
            pkgs.glib # glib-compile-schemas
          ];
          shellHook = ''
            export PYTHONPATH=$PWD/ocr''${PYTHONPATH:+:$PYTHONPATH}
            export SCREEN_TEXT_TEST_FONT=${pkgs.dejavu_fonts}/share/fonts/truetype/DejaVuSans.ttf
          '';
        };
      });

      formatter = forAllSystems (pkgs: pkgs.nixfmt-rfc-style);
    };
}

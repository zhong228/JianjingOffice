# Entry point so `nix-build packaging/nix` works from a repo checkout. The
# expression needs the repo's own icon files (see jianjingoffice.nix).
{ pkgs ? import <nixpkgs> { } }:
pkgs.callPackage ./jianjingoffice.nix { }

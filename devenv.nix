{ pkgs, ... }:

{
  packages = [
    pkgs.nodejs_22
    pkgs.gitleaks
    pkgs.jq
    pkgs.python3
    pkgs.actionlint
  ];

  languages.javascript = {
    enable = true;
    package = pkgs.nodejs_22;
    npm.enable = true;
  };

  git-hooks.hooks = {
    end-of-file-fixer = {
      enable = true;
      excludes = [ "^devenv\\.lock$" ];
    };
    trim-trailing-whitespace.enable = true;

    gitleaks-scan = {
      enable = true;
      name = "gitleaks";
      entry = "${pkgs.gitleaks}/bin/gitleaks protect --staged --config .gitleaks.toml";
      pass_filenames = false;
    };

    oxfmt = {
      enable = true;
      name = "oxfmt";
      entry = "./node_modules/.bin/oxfmt --check";
      files = "\\.(ts|tsx|js|jsx|mjs|cjs|json)$";
    };

    oxlint = {
      enable = true;
      name = "oxlint";
      entry = "./node_modules/.bin/oxlint";
      files = "\\.(ts|tsx|mjs|cjs)$";
    };

    actionlint = {
      enable = true;
      name = "actionlint";
      entry = "${pkgs.actionlint}/bin/actionlint";
      files = "^\\.github/workflows/.*\\.ya?ml$";
    };
  };
}

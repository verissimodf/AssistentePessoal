import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      ".output",
      ".vinxi",
      ".remember/**",
      // Ambientes Python (bandit/venv) e caches não fazem parte do código do painel:
      // sem isto o Prettier reprova arquivos de terceiros e o lint fica inutilizável.
      "venv/**",
      "**/venv/**",
      "**/__pycache__/**",
      "server/node_modules/**",
      // Checkouts e binários de terceiros das stacks externas (não são código do painel).
      "deploy/services/cal.diy/**",
      "deploy/services/appflowy/**",
      "deploy/studio-sd/runtime/**",
      // Worktrees de agentes (checkouts completos aninhados) não são código do painel: sem
      // isto o lint reprova arquivos de outra árvore que nem faz parte deste checkout.
      ".claude/**",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Novas regras estritas introduzidas em eslint-plugin-react-hooks@7 e @eslint/js@10 (#138/#141):
      // mantidas como aviso enquanto a migração gradual para React Query / React Compiler avança.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/immutability": "warn",
      "preserve-caught-error": "warn",
      "no-useless-assignment": "warn",
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      // Named exports below are stable shared helpers/types from UI modules; they are not
      // component state and are intentionally imported outside their declaring modules.
      "react-refresh/only-export-components": [
        "warn",
        {
          allowConstantExport: true,
          allowExportNames: [
            "AUTH_TEXT",
            "useAuthText",
            "ChannelResult",
            "ConnResult",
            "connectionText",
            "connectionErrorText",
            "badgeVariants",
            "buttonVariants",
            "useFormField",
            "navigationMenuTriggerStyle",
            "useSidebar",
            "toggleVariants",
            "LANGS",
            "useI18n",
            "speechLang",
            "getOriginBadge",
            "parseDocError",
          ],
        },
      ],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  eslintPluginPrettier,
);

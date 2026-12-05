import js from "@eslint/js";
import globals from "globals";

export default [
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.webextensions,
      },
    },
    rules: {
      "no-unused-vars": "warn",
      "no-console": "off"
    },
  },
  {
    files: ["source/*/popup.js"],
    languageOptions: {
      globals: {
        checkEngagement: "readonly",
        seedEngagement: "readonly",
        ENGAGEMENT_CONFIG: "readonly",
        copyShareLink: "readonly",
        recordEngagementShown: "readonly",
        snoozeEngagement: "readonly",
        dismissEngagement: "readonly",
      },
    },
  },
  {
    // These functions are shared with popup.js through classic script tags.
    files: ["source/*/engagement.js"],
    languageOptions: { sourceType: "script" },
  },
];

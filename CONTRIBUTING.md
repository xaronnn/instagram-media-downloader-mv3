# Contributing

Use Node.js 24 and run `node --test` from the repository root. No package installation is needed. Check changed scripts with `node --check filename.js`.

For translations, add the locale to `languages` in `i18n.js` and append a translation to every row in the same order. Preserve numbered placeholders. English is the fallback. Use textContent for dynamic labels.

Before opening a pull request:

- Load the unpacked extension and refresh existing Instagram tabs.
- Check both language selectors, persistence after reload, long German labels, and keyboard navigation.
- Check a profile grid, a carousel mid-transition, a story preview, and an open post dialog.
- Try one save, one canceled save, and a mixed batch. Verify that canceling a file never retries it.
- Describe browser versions, results, and outstanding issues. Use only synthetic or redacted examples.

interface ImportMeta {
  /** Filled in by Vite while building: the content of files. */
  glob<Content>(
    pattern: string,
    options: { readonly query: string; readonly import: string; readonly eager: true },
  ): Record<string, Content>;
}

// GitHub repository search, 2026-12-26 UTC. Each page was complete (see README).
// Keep only public repository names in response order. No snippets or model output.
export const searches = new Map<string, string[]>([
  ['full text search', [
    'RediSearch/RediSearch', 'hibernate/hibernate-search', 'nextapps-de/flexsearch',
    'toshi-search/Toshi', 'manticoresoftware/manticoresearch', 'timescale/pg_textsearch',
    'Casecommons/pg_search', 'teamtnt/tntsearch',
  ]],
  ['documentation search', [
    'just-the-docs/just-the-docs', 'vespa-engine/documentation', 'zealdocs/zeal',
    'JakeWharton/SdkSearch', 'PHP-CMSIG/search', 'algolia/docsearch', 'onweru/compose',
    'milvus-io/milvus-docs',
  ]],
  ['documentation "search"', [
    'just-the-docs/just-the-docs', 'vespa-engine/documentation', 'zealdocs/zeal',
    'JakeWharton/SdkSearch', 'PHP-CMSIG/search', 'algolia/docsearch', 'onweru/compose',
    'milvus-io/milvus-docs',
  ]],
  ['browser search library', [
    'zealdocs/zeal', 'nextapps-de/flexsearch', 'fergiemcdowall/search-index',
    'azure-contrib/node-azure-search', 'poloclub/mememo', 'yusufhilmi/client-vector-search',
    'saihon/advanced-library-search', 'ythx-101/x-tweet-fetcher',
  ]],
  ['search HTTP API', [
    'outpoot/vyntr', 'loklak/loklak_server', 'NetLops/SoSearch', 'ShawTim/gemini-app2api',
    'ocelma/python-itunes', 'IndianOpenSourceFoundation/dynamic-cli',
    'serpapi/serpapi-ruby', 'gimite/tweet-search-stream',
  ]],
  ['offline desktop search', [
    'jhlee0409/omnilogue', 'rodrigogs/whats-reader', 'swendlcode/stack-desktop',
    'blue-idea/linkit', 'Poetrynan/ZettleAgent', 'iamprivacy/Waves', 'ajayrmk/trnscrb',
    'erroralex/Latent-Library',
  ]],
]);

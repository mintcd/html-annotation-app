import { defineSchema, Type } from '@mintcd/sync-engine/schema';
import { defineSyncConfig } from '@mintcd/sync-engine';

export const schema = defineSchema({
  Website: {
    origin: Type.String,
    title: Type.String,
    createdAt: Type.String,
    updatedAt: Type.String,
  },
  Page: {
    website: 'Website',
    url: Type.String,
    title: Type.String,
    createdAt: Type.String,
    updatedAt: Type.String,
  },
  Annotation: {
    page: 'Page',
    exact: Type.String,
    prefix: Type.String,
    suffix: Type.String,
    html: Type.String,
    color: 'HighlightColor',
    comment: Type.String,
    createdAt: Type.String,
    updatedAt: Type.String,
  },
  PageNote: {
    page: 'Page',
    content: Type.String,
    format: Type.String,
    createdAt: Type.String,
    updatedAt: Type.String,
  },
  HighlightColor: {
    hex_code: Type.String,
    semantics: Type.String,
  },
  SiteCookie: {
    website: 'Website',
    cookie: Type.String,
    updatedAt: Type.String,
  },
});

export type AppSchema = typeof schema;

export default defineSyncConfig({
  schema,
  framework: 'vinext',
  binding: 'DB',
  endpoint: '/api/sync',
  dbName: 'html-annotation',
  replica: 'partial',
  authorizeModule: './authorize.ts',
  sqlOut: 'migrations/0011_sync_v3_initial.sql',
  clientOut: 'lib/sync.ts',
  snapshotPageSize: 50,
});

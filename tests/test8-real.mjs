// The real smart-search model: downloads about 138 MB and runs it. This is the
// only run that does; start it by name when the model, the worker or its
// caching changed: node test8-real.mjs [steps]  (same steps as test8.mjs)
process.env.REAL_MODEL = '1';
await import('./test8.mjs');

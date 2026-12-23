// The tests that check what is on the screen were written in Korean, from the time when the app had
// no other language. This makes a test run speak it, unless the test says which one it wants.
process.env.AIBO_LANGUAGE ??= 'ko'
const { isLanguage, speak } = await import('../src/index.ts')
await import('../src/all.ts')
if (isLanguage(process.env.AIBO_LANGUAGE)) speak(process.env.AIBO_LANGUAGE)
export {}

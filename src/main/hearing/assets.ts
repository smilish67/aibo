// Verified against release b5907 and the model repository's Git LFS pointers. See HEARING.md.
export const ENGINE = {
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
  size: 9168428,
  sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b'
}
const repository =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/'
export const MODELS = {
  base: {
    url: repository + 'ggml-base-q5_1.bin',
    size: 59707625,
    sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898'
  },
  small: {
    url: repository + 'ggml-small-q5_1.bin',
    size: 190085487,
    sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb'
  }
}
export const ENGINE_FILES: Record<string, string> = {
  'ggml-base.dll': '8d39c07aa87336605b9f635a620dca54717a05ee469a0a8360a98548c13f79f0',
  'ggml-cpu-alderlake.dll': 'ad8f82b0844638d32ae3430164253c2959c6ced3df91dfe537bf4a4659a78192',
  'ggml-cpu-cannonlake.dll': 'ee77279108cabd969f343d59e1b276cd4865e253fd9a95ff2964a3ffc8deb1e1',
  'ggml-cpu-cascadelake.dll': '5fc36128c3fd4bdd9695a15a6fb107f0ddae8dfdfff5ebeb2c164cb86fab6c44',
  'ggml-cpu-haswell.dll': '4f73242546d21ac9d969d7f0b65b59425b6735f200a282217e4bcdb1241b7412',
  'ggml-cpu-icelake.dll': '0c81fb0c1eb667d16704db6769746452204765948e0acccf5a4ac0c24d48de87',
  'ggml-cpu-sandybridge.dll': '7359322839c10611644a5f4905ae2bf94727f0d75199f7952c0156bbc07428a4',
  'ggml-cpu-skylakex.dll': '1677c24c9dfc47e78af1a23151c39d7275198bc6195c6d3c6b303ab845527d48',
  'ggml-cpu-sse42.dll': '12750ca1f363f89aac65897eec07e263f529fd4935d0ee12922663c7904b95e2',
  'ggml-cpu-x64.dll': 'c693e520294a5c4c664676d32a5adbd4dd4afc737abd7f722299833d46807ad1',
  'ggml.dll': '854b3c776bf7b5dfe12dc64206a81fece241582d49adff87346b934e1f006361',
  'whisper-cli.exe': '5d6dfed3346283b7deda6059540903c9fcffb438bdb9691dbbef8703215e74ab',
  'whisper.dll': '9b97c86cc0980bf630c673916b2ab7a3f8f591bc8ed59361210d21d111b61e79'
}

export const LICENSES = `whisper.cpp b5907 <https://github.com/ggml-org/whisper.cpp/releases/tag/b5907>
Copyright (c) 2023-2026 The ggml authors
Whisper model weights <https://github.com/openai/whisper>
Copyright (c) 2022 OpenAI
GGML conversion <https://huggingface.co/ggerganov/whisper.cpp>

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

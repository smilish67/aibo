// Original releases, fixed Git revisions and SHA-256 values. See ONDEVICE.md.
export const CPU = {
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-win-cpu-x64.zip',
  size: 25741203,
  sha256: '5d91f747a77f5418ba825ec7f6b7a51c31fdbada720a51ad6ba3c3982525fbef'
}

export const MODEL = {
  url: 'https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/Qwen3-1.7B-Q4_K_M.gguf',
  size: 1107409472,
  sha256: 'b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897'
}

export const LICENSES = {
  'QWEN-LICENSE.txt': {
    url: 'https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/90862c4b9d2787eaed51d12237eafdfe7c5f6077/LICENSE',
    size: 11544,
    sha256: '5de36594c10839788a8c589443a8ef9d8b8d17c65a1b5807206ae037fc36c6bd'
  },
  'LLAMA-LICENSE.txt': {
    url: 'https://raw.githubusercontent.com/ggml-org/llama.cpp/b13171/LICENSE',
    size: 1078,
    sha256: '94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d'
  }
}

export const CPU_FILES: Record<string, string> = {
  'ggml-base.dll': '98b61e5f1fa447c1805d7599ab1ddcccd70251c82079d5c3f27f7fbef0a7cac9',
  'ggml-cpu-alderlake.dll': 'a549250affa980778027b7111c26324e6e68e53caf3c57ca28e32f6b97c07686',
  'ggml-cpu-cannonlake.dll': '906ba35ce7df2ab5b47a387229c1ebc69caaf5d1d025ddcdf8f8abeac6dd5740',
  'ggml-cpu-cascadelake.dll': 'b8d527157d9e842aba89430868cd6b6d27b24cc2a6d30fdf56cba7761ef214ba',
  'ggml-cpu-cooperlake.dll': 'a1c0213789442dcf66f43755a73bcbc42354adef2a545de2b5fb38c2d9c0c508',
  'ggml-cpu-haswell.dll': 'e1be941ade1082d8b04b3aedc382348d9be19ce0d21f505c12596bc9d200670d',
  'ggml-cpu-icelake.dll': '94ec674c20a8cae73b556791fdcf557a9d801de0c7575c51a1dc92c2e057050a',
  'ggml-cpu-ivybridge.dll': '0ad30830ba11692cbc985875037a1600b892aec90380782e71430f5c3157e17f',
  'ggml-cpu-piledriver.dll': 'b6904559a6e1cd644557bd0e6047aa88f1fa3105c9de74c058461e6929f00aac',
  'ggml-cpu-sandybridge.dll': '6ca06a8b28d010af5880e3ee9f7214974281b79f94de7aaf562ac5ca3d602fd5',
  'ggml-cpu-sapphirerapids.dll': '8e24c7977d6252b2271c9f27c286817241546c9654d4d60020d470fd8fbedb5c',
  'ggml-cpu-skylakex.dll': 'cae807d6d236aa286a7a4f1a6f8a411c4774561d2f3057308fd47d16d6d70acf',
  'ggml-cpu-sse42.dll': '20529e3d659ec44e8edb0f577788e6f264d04a35a17b7bbafd0ecf8f583079f1',
  'ggml-cpu-x64.dll': 'fd4957f8306ae6fbf67282a1cad9ba0cd9a74630e7763f1296a85d8931e7bfa8',
  'ggml-cpu-zen4.dll': 'b64fe9d85be2c679e486901a8149afee27fbbaa636b49f540908c91d5f3c30bc',
  'ggml.dll': '5287c4d70ff6b95af6fa4404657f4ecd703090b22d37edf84c3cb03860239a55',
  'libomp.dll': '1e4222f195d84e7355109d778e751dfe3c085e42c947f7fe3d7853181329dd40',
  'LICENSE-LLVM-OpenMP': 'fdad1758a9e1f9d5a81e18879b3406772115edc92c24bfa36b70c654f325e8e4',
  'llama-common.dll': '464eabe4fb2f37e2c517e7e4b670238bd43bc7916283c2f6d32e96eedc6402de',
  'llama-completion-impl.dll': 'dc16eb90d25eb7752d5b7b5d42bcda0237f1402b1586cca2e2c419f71213b66f',
  'llama-completion.exe': '5750969b086164cf113b770de580ace1e41d00f07c3477bf87ffa93b40752da4',
  'llama.dll': '487bdf111f932819f892907f4b66c0dac21a4bb8380374ed1f42b931cecd10c2'
}

export const NOTICE = `Qwen3-1.7B weights, Copyright 2025 Alibaba Cloud. Apache-2.0.
Original model: https://huggingface.co/Qwen/Qwen3-1.7B
GGUF Q4_K_M conversion by Unsloth: https://huggingface.co/unsloth/Qwen3-1.7B-GGUF
llama.cpp b13171, Copyright (c) 2023-2026 The ggml authors. MIT.
https://github.com/ggml-org/llama.cpp/releases/tag/b13171
OpenMP runtime: see LICENSE-LLVM-OpenMP.
Aibo uses the release files and the converted model unchanged.
`

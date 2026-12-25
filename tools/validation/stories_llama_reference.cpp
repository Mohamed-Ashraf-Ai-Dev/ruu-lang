// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Standalone reference witness using llama.cpp b13171. Not linked by Ruu.
#include "llama.h"
#include "ggml.h"
#include "ggml-backend.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>
static bool cb(ggml_tensor * t, bool ask, void *) {
  const char * n=t->name;
  const bool take = !std::strcmp(n,"kqv_out-0") || !std::strcmp(n,"l_out-0") || !std::strcmp(n,"result_norm") || !std::strcmp(n,"result_output") ||
    (t->op==GGML_OP_GET_ROWS && t->src[0] && !std::strcmp(t->src[0]->name,"token_embd.weight"));
  if (ask || !take) return take;
  if (t->type != GGML_TYPE_F32 || !ggml_is_contiguous(t)) return false;
  std::vector<float> data(ggml_nelements(t));
  ggml_backend_tensor_get(t,data.data(),0,ggml_nbytes(t));
  std::printf("%s %lld %lld %lld %lld",t->op==GGML_OP_GET_ROWS?"embedding":n,(long long)t->ne[0],(long long)t->ne[1],(long long)t->ne[2],(long long)t->ne[3]);
  for (const auto v : data) std::printf(" %.17g",v);
  std::printf("\n");
  return true;
}
int main(int argc,char **argv) {
  if (argc<3) return 1;
  llama_backend_init(); ggml_backend_load_all();
  auto mp=llama_model_default_params(); mp.n_gpu_layers=0;
  auto *model=llama_model_load_from_file(argv[1],mp); if (!model) return 2;
  auto cp=llama_context_default_params();
  cp.n_ctx=128; cp.n_threads=cp.n_threads_batch=1; cp.flash_attn_type=LLAMA_FLASH_ATTN_TYPE_DISABLED;
  cp.type_k=cp.type_v=GGML_TYPE_F32; cp.cb_eval=cb;
  auto *ctx=llama_init_from_model(model,cp); if (!ctx) return 3;
  std::vector<llama_token> tokens; for(int i=2;i<argc;i++) tokens.push_back(std::atoi(argv[i]));
  if(llama_decode(ctx,llama_batch_get_one(tokens.data(),tokens.size()))) return 4;
  auto * logits=llama_get_logits_ith(ctx,-1);
  const int n = llama_vocab_n_tokens(llama_model_get_vocab(model));
  std::printf("logits %d 1 1 1",n); for (int i=0;i<n;i++) std::printf(" %.17g",logits[i]); std::printf("\n");
  llama_free(ctx); llama_model_free(model); llama_backend_free();
}

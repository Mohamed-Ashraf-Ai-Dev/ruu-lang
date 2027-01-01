# Tensor and scalar autograd

`import tensor;` uses the bundled Ruu module. It does not link a native math library.

- A tensor stores dense row-major `float64` values. Construct it with `tensor::from(shape, data)` or `tensor::full(shape, value)`. Dimensions must be positive, and the product cannot exceed 16,777,216. An empty shape is a rank-zero scalar and holds one value.
- `rank`, `dim`, `len`, `at`, and `flat_at` read its shape and values. Invalid indices return `none`. `reshape` consumes the input tensor and moves its data into the new shape without copying the elements.
- `add`, `sub`, and `mul` require equal shapes, without broadcasting. `matmul` accepts only rank-two operands `[m,k]` and `[k,n]`. It returns `[m,n]`.
- `softmax` subtracts the row maximum before exponentiating. It and `layernorm` operate on the last axis, which must exist. `layernorm` requires positive finite epsilon and does not apply learned scale or bias.
- `tape`, `scalar`, `scalar_add`, `scalar_sub`, `scalar_mul`, `backward`, `value`, and `grad` implement scalar reverse-mode differentiation. IDs are indices local to one tape. `backward` clears old gradients and seeds the chosen loss with one. This is not tensor-wide automatic differentiation: the tensor operations above are forward-only.

## Try it

```sh
node bin/ruu.js run examples/tensor/train.ruu
node --test tests/tensor_core.test.js
node bin/ruu.js run examples/tensor-bench/main.ruu
```

The training example learns multiplication from a grid of 256 input pairs. It checks all six weights against an independent forward-only central difference before training. The first and last printed mean squared errors are about 0.099 and 2.30e-8. The tests run the operators, gradient check, and training on the interpreter, Node JS, LLVM, and WASM/WASI when available.

## Matmul baseline

Two 128 by 128 matrices, 2,097,152 multiply-adds (4,194,304 FLOPs counting multiply and add separately). The clock covers one matmul including allocation of its output, not input setup or compilation. Host: Intel Xeon Platinum 8375C, x86_64 Linux, Node 22, Zig 0.17.1. Three readings in milliseconds:

| Backend | Runs (ms) | Median (ms) |
| --- | --- | --- |
| Interpreter | 3767 / 3806 / 3814 | 3806 |
| Node JS | 269 / 248 / 265 | 265 |
| Native LLVM | 7 / 7 / 6 | 7 |
| WASM/WASI (Node) | 16 / 12 / 12 | 12 |

At the 7 ms LLVM median, this is about 300 million multiply-adds/s, or 599 MFLOP/s. These are host measurements at millisecond resolution, not Android performance numbers.

**Experimental on native:** the Linux allocator counter reported 660,160 bytes live after three matmuls and 1,053,808 after six, with 266,512 before any matmul. That is 131,216 additional live bytes and 10 live blocks per benchmark iteration, including the multiplication, result access, and the output print. The size histogram shows one output-sized allocation (131,072 bytes) retained per iteration. Do not use this baseline as evidence of memory stability for long-running native workloads.

To build the same source as an Android benchmark from a checkout with the Android toolchain:

```sh
node bin/ruu.js build android examples/tensor-bench/main.ruu --out=out/tensor-bench
```

In the emulator, install the debug APK, clear the benchmark's prior log on a fresh test emulator, and launch `dev.ruu.tensorbench` normally. `adb logcat -d -s ruu:I` must show three `128x128x128 ... ms; corners 16.0 16.0` lines from this launch. Missing lines are not a timing result. Record the image ABI and API level with the three times. An x86_64 emulator does not establish ARM64 phone performance.

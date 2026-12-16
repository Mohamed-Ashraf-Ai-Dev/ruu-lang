0000000000000020 <ruuf_main>:
  20:	push   %rbp
  21:	mov    %rsp,%rbp
  24:	push   %r15
  26:	push   %r14
  28:	push   %r13
  2a:	push   %r12
  2c:	push   %rbx
  2d:	sub    $0x28,%rsp
  31:	data16 lea 0x0(%rip),%rdi        # 39 <ruuf_main+0x19>
  39:	data16 data16 rex.W call 41 <ruuf_main+0x21>
  41:	mov    (%rax),%ebx
  43:	data16 lea 0x0(%rip),%rdi        # 4b <ruuf_main+0x2b>
  4b:	data16 data16 rex.W call 53 <ruuf_main+0x33>
  53:	cmp    $0x270f,%ebx
  59:	jg     38c <ruuf_main+0x36c>
  5f:	cmp    (%rax),%rbp
  62:	jb     38c <ruuf_main+0x36c>
  68:	data16 lea 0x0(%rip),%rdi        # 70 <ruuf_main+0x50>
  70:	data16 data16 rex.W call 78 <ruuf_main+0x58>
  78:	inc    %ebx
  7a:	lea    0x0(%rip),%r15        # 81 <ruuf_main+0x61>
  81:	movq   $0xfffffffffff14d2e,-0x38(%rbp)
  89:	xor    %r13d,%r13d
  8c:	mov    %ebx,(%rax)
  8e:	xor    %eax,%eax
  90:	jmp    bf <ruuf_main+0x9f>
  92:	data16 data16 data16 data16 cs nopw 0x0(%rax,%rax,1)
  a0:	addq   $0xb505,-0x38(%rbp)
  a8:	lea    0x0(%rip),%r15        # af <ruuf_main+0x8f>
  af:	inc    %r13
  b2:	cmp    $0x4e20,%r13
  b9:	je     31b <ruuf_main+0x2fb>
  bf:	mov    %rax,-0x30(%rbp)
  c3:	movabs $0xbe82fa0be82fa0bf,%rax
  cd:	mov    %r13,%rdx
  d0:	movabs $0x8dc6ae2c94f9c505,%rcx
  da:	lea    0x0(%rip),%rbx        # e1 <ruuf_main+0xc1>
  e1:	mov    $0xe,%r8d
  e7:	mov    %r15,%rsi
  ea:	mulx   %rax,%r12,%r12
  ef:	mulx   %rcx,%rcx,%rcx
  f4:	shr    $0x5,%r12
  f8:	mov    %rcx,-0x40(%rbp)
  fc:	movabs $0x5f417d05f417d06,%rcx
 106:	imul   $0x2b,%r12,%rax
 10a:	mov    %r12,%rdx
 10d:	mulx   %rcx,%r14,%r14
 112:	mov    $0x14,%ecx
 117:	mov    %rbx,%rdx
 11a:	neg    %rax
 11d:	lea    -0x15(%r13,%rax,1),%rdi
 122:	call   127 <ruuf_main+0x107>
 127:	movabs $0xffff4afb19980b5b,%rcx
 131:	movabs $0xfffe95f6333016b6,%rdx
 13b:	add    %rax,%rcx
 13e:	cmp    %rdx,%rcx
 141:	ja     170 <ruuf_main+0x150>
 143:	mov    $0xb505,%edx
 148:	mov    $0x2,%edi
 14d:	mov    $0x14,%r9d
 153:	movl   $0x12,(%rsp)
 15a:	mov    %rax,%rsi
 15d:	mov    %r15,%rcx
 160:	mov    %rbx,%r8
 163:	call   168 <ruuf_main+0x148>
 168:	jmp    177 <ruuf_main+0x157>
 16a:	nopw   0x0(%rax,%rax,1)
 170:	imul   $0xb505,%rax,%rax
 177:	imul   $0x2b,%r14,%rcx
 17b:	mov    %r12,%rdx
 17e:	mov    %rax,%rsi
 181:	sar    $0x3f,%rsi
 185:	mov    %rax,%r14
 188:	movabs $0x8000000000000000,%rdi
 192:	sub    %rcx,%rdx
 195:	imul   $0xb505,%rdx,%rdx
 19c:	add    $0xfffffffffff12697,%rdx
 1a3:	mov    %rdx,%rcx
 1a6:	sar    $0x3f,%rcx
 1aa:	add    %rdx,%r14
 1ad:	adc    %rcx,%rsi
 1b0:	mov    %r14,%rcx
 1b3:	add    %rdi,%rcx
 1b6:	adc    $0xffffffffffffffff,%rsi
 1ba:	cmp    $0xffffffffffffffff,%rsi
 1be:	je     1e4 <ruuf_main+0x1c4>
 1c0:	lea    0x0(%rip),%rcx        # 1c7 <ruuf_main+0x1a7>
 1c7:	mov    $0x14,%r9d
 1cd:	movl   $0x25,(%rsp)
 1d4:	xor    %edi,%edi
 1d6:	mov    %rax,%rsi
 1d9:	mov    %rbx,%r8
 1dc:	call   1e1 <ruuf_main+0x1c1>
 1e1:	mov    %rax,%r14
 1e4:	movabs $0x7ffffffffff10000,%rax
 1ee:	cmp    %rax,%r14
 1f1:	jl     220 <ruuf_main+0x200>
 1f3:	mov    $0xf0000,%edx
 1f8:	lea    0x0(%rip),%rcx        # 1ff <ruuf_main+0x1df>
 1ff:	mov    $0x14,%r9d
 205:	movl   $0x3d,(%rsp)
 20c:	xor    %edi,%edi
 20e:	mov    %r14,%rsi
 211:	mov    %rbx,%r8
 214:	call   219 <ruuf_main+0x1f9>
 219:	mov    %rax,%r14
 21c:	jmp    227 <ruuf_main+0x207>
 21e:	xchg   %ax,%ax
 220:	add    $0xf0000,%r14
 227:	mov    -0x40(%rbp),%rcx
 22b:	imul   $0x1db2d2,%r12,%rax
 232:	mov    -0x38(%rbp),%r12
 236:	shr    $0xa,%rcx
 23a:	sub    %rax,%r12
 23d:	imul   $0x1e67d7,%rcx,%rax
 244:	movabs $0xffffffff00000000,%rcx
 24e:	sub    %rax,%r12
 251:	sar    $0x10,%r12
 255:	lea    -0x80000000(%r12),%rax
 25d:	cmp    %rcx,%rax
 260:	jae    28a <ruuf_main+0x26a>
 262:	lea    0x0(%rip),%rsi        # 269 <ruuf_main+0x249>
 269:	lea    0x0(%rip),%rdx        # 270 <ruuf_main+0x250>
 270:	mov    $0x15,%r8d
 276:	mov    $0x19,%r9d
 27c:	mov    %r12,%rdi
 27f:	mov    %rbx,%rcx
 282:	call   287 <ruuf_main+0x267>
 287:	mov    %rax,%r12
 28a:	sar    $0x10,%r14
 28e:	movabs $0xffffffff00000000,%rcx
 298:	lea    -0x80000000(%r14),%rax
 29f:	cmp    %rcx,%rax
 2a2:	jae    2cc <ruuf_main+0x2ac>
 2a4:	lea    0x0(%rip),%rsi        # 2ab <ruuf_main+0x28b>
 2ab:	lea    0x0(%rip),%rdx        # 2b2 <ruuf_main+0x292>
 2b2:	mov    $0x16,%r8d
 2b8:	mov    $0x19,%r9d
 2be:	mov    %r14,%rdi
 2c1:	mov    %rbx,%rcx
 2c4:	call   2c9 <ruuf_main+0x2a9>
 2c9:	mov    %rax,%r14
 2cc:	mov    -0x30(%rbp),%rsi
 2d0:	mov    $0xff000000,%edx
 2d5:	cmp    $0x1d,%r12
 2d9:	ja     2ec <ruuf_main+0x2cc>
 2db:	cmp    $0x1d,%r14
 2df:	ja     2ec <ruuf_main+0x2cc>
 2e1:	lea    (%r14,%r14,2),%rax
 2e5:	lea    (%rax,%r12,8),%rdx
 2e9:	sub    %r12,%rdx
 2ec:	mov    %rdx,%rax
 2ef:	add    %rsi,%rax
 2f2:	jae    a0 <ruuf_main+0x80>
 2f8:	lea    0x0(%rip),%rcx        # 2ff <ruuf_main+0x2df>
 2ff:	mov    $0x1a,%r9d
 305:	movl   $0xf,(%rsp)
 30c:	xor    %edi,%edi
 30e:	mov    %rbx,%r8
 311:	call   316 <ruuf_main+0x2f6>
 316:	jmp    a0 <ruuf_main+0x80>
 31b:	test   %rax,%rax
 31e:	jns    349 <ruuf_main+0x329>
 320:	lea    0x0(%rip),%rsi        # 327 <ruuf_main+0x307>
 327:	lea    0x0(%rip),%rdx        # 32e <ruuf_main+0x30e>
 32e:	lea    0x0(%rip),%rcx        # 335 <ruuf_main+0x315>
 335:	mov    $0x1d,%r8d
 33b:	mov    $0x17,%r9d
 341:	mov    %rax,%rdi
 344:	call   349 <ruuf_main+0x329>
 349:	lea    0x0(%rip),%rsi        # 350 <ruuf_main+0x330>
 350:	mov    %rax,%rdi
 353:	call   358 <ruuf_main+0x338>
 358:	mov    %rax,%rdi
 35b:	mov    %rax,%rbx
 35e:	call   363 <ruuf_main+0x343>
 363:	mov    %rbx,%rdi
 366:	call   36b <ruuf_main+0x34b>
 36b:	data16 lea 0x0(%rip),%rdi        # 373 <ruuf_main+0x353>
 373:	data16 data16 rex.W call 37b <ruuf_main+0x35b>
 37b:	decl   (%rax)
 37d:	add    $0x28,%rsp
 381:	pop    %rbx
 382:	pop    %r12
 384:	pop    %r13
 386:	pop    %r14
 388:	pop    %r15
 38a:	pop    %rbp
 38b:	ret    
 38c:	lea    0x0(%rip),%rdi        # 393 <ruuf_main+0x373>
 393:	mov    $0x5,%esi
 398:	mov    $0x1,%edx
 39d:	call   3a2 <ruuf_main+0x382>
 3a2:	data16 data16 data16 data16 cs nopw 0x0(%rax,%rax,1)

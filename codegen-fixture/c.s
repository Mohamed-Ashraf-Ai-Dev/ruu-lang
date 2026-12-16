0000000000001060 <main>:
    1060:	endbr64 
    1064:	sub    $0x8,%rsp
    1068:	xor    %edi,%edi
    106a:	xor    %r8d,%r8d
    106d:	mov    $0xff000000,%r10d
    1073:	movabs $0xbe82fa0be82fa0bf,%r9
    107d:	jmp    10a4 <main+0x44>
    107f:	nop
    1080:	lea    0x0(,%rax,8),%ecx
    1087:	add    $0x1,%rdi
    108b:	sub    %eax,%ecx
    108d:	lea    (%rdx,%rdx,2),%eax
    1090:	add    %ecx,%eax
    1092:	cltq   
    1094:	add    %rax,%r8
    1097:	cmp    $0x4e20,%rdi
    109e:	je     113c <main+0xdc>
    10a4:	mov    %rdi,%rax
    10a7:	mov    %rdi,%rsi
    10aa:	mul    %r9
    10ad:	shr    $0x5,%rdx
    10b1:	lea    (%rdx,%rdx,4),%rax
    10b5:	mov    %rdx,%rcx
    10b8:	lea    (%rdx,%rax,4),%rax
    10bc:	lea    (%rdx,%rax,2),%rax
    10c0:	sub    %rax,%rsi
    10c3:	mov    %rdx,%rax
    10c6:	mul    %r9
    10c9:	sub    $0x15,%esi
    10cc:	movslq %esi,%rsi
    10cf:	shr    $0x5,%rdx
    10d3:	lea    (%rdx,%rdx,4),%rax
    10d7:	lea    (%rdx,%rax,4),%rax
    10db:	lea    (%rdx,%rax,2),%rax
    10df:	sub    %rax,%rcx
    10e2:	sub    $0x15,%ecx
    10e5:	movslq %ecx,%rcx
    10e8:	lea    (%rsi,%rcx,1),%rax
    10ec:	imul   $0xb505,%rax,%rax
    10f3:	imul   $0xffffffffffff4afb,%rsi,%rsi
    10fa:	imul   $0xb505,%rcx,%rcx
    1101:	add    $0xf0000,%rax
    1107:	sar    $0x10,%rax
    110b:	lea    0xf0000(%rsi,%rcx,1),%rdx
    1113:	sar    $0x10,%rdx
    1117:	cmp    $0x1d,%eax
    111a:	ja     1125 <main+0xc5>
    111c:	cmp    $0x1d,%edx
    111f:	jbe    1080 <main+0x20>
    1125:	mov    %r10,%rax
    1128:	add    $0x1,%rdi
    112c:	add    %rax,%r8
    112f:	cmp    $0x4e20,%rdi
    1136:	jne    10a4 <main+0x44>
    113c:	mov    %r8,%rdx
    113f:	lea    0xebe(%rip),%rsi        # 2004 <_IO_stdin_used+0x4>
    1146:	mov    $0x1,%edi
    114b:	xor    %eax,%eax
    114d:	call   1050 <__printf_chk@plt>
    1152:	xor    %eax,%eax
    1154:	add    $0x8,%rsp
    1158:	ret    
    1159:	nopl   0x0(%rax)

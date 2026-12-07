// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The four things Ruu's standard library cannot do for a server: listen, accept,
// read a whole HTTP request and write a reply. Ruu has a TCP *client*
// (net::tcp_connect) and no way to pass a raw pointer across the FFI boundary, so
// this shim exists and every buffer it hands back is a malloc'd C string that Ruu
// adopts and frees.
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <netinet/in.h>
#include <sys/socket.h>

// A listening socket on 127.0.0.1:port, or -1.
long ruu_listen(long port) {
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) return -1;
  int yes = 1;
  setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes);
  struct sockaddr_in addr;
  memset(&addr, 0, sizeof addr);
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  addr.sin_port = htons((unsigned short)port);
  if (bind(fd, (struct sockaddr *)&addr, sizeof addr) != 0) { close(fd); return -1; }
  if (listen(fd, 16) != 0) { close(fd); return -1; }
  return fd;
}

long ruu_accept(long fd) {
  int c = accept((int)fd, 0, 0);
  return (long)c;
}

// Reads one request: the header block up to \r\n\r\n, then Content-Length bytes of
// body. Returns a malloc'd NUL-terminated buffer, which Ruu takes ownership of.
char *ruu_read_request(long fd) {
  size_t cap = 8192, len = 0;
  char *buf = malloc(cap);
  if (!buf) return 0;
  size_t header_end = 0;
  long content_length = -1;
  for (;;) {
    if (len + 1 >= cap) {
      cap *= 2;
      char *bigger = realloc(buf, cap);
      if (!bigger) { free(buf); return 0; }
      buf = bigger;
    }
    ssize_t n = read((int)fd, buf + len, cap - len - 1);
    if (n <= 0) { buf[len] = 0; return buf; }
    len += (size_t)n;
    buf[len] = 0;
    if (header_end == 0) {
      char *p = strstr(buf, "\r\n\r\n");
      if (p) {
        header_end = (size_t)(p - buf) + 4;
        // find Content-Length, case-insensitive on the name
        char *h = buf;
        while (h < p) {
          char *eol = strstr(h, "\r\n");
          if (!eol) break;
          if (!strncasecmp(h, "Content-Length:", 15)) content_length = strtol(h + 15, 0, 10);
          h = eol + 2;
        }
      }
    }
    if (header_end > 0) {
      if (content_length <= 0) return buf;
      if (len >= header_end + (size_t)content_length) return buf;
    }
  }
}

long ruu_write(long fd, const char *s, long len) {
  long done = 0;
  while (done < len) {
    ssize_t n = write((int)fd, s + done, (size_t)(len - done));
    if (n <= 0) return done;
    done += (long)n;
  }
  return done;
}

long ruu_close(long fd) {
  return (long)close((int)fd);
}

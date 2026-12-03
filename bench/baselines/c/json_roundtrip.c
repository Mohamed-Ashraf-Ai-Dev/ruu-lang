/* Baseline: JSON build/parse/walk/stringify in C (gcc -O2).
   Small strict recursive-descent parser for the same document shape the
   Ruu kernel generates: an array of objects with int, float and string-array
   fields. Numbers parse as int64 when they have no '.', else double. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

typedef enum { J_INT, J_FLOAT, J_STR, J_ARR, J_OBJ } Kind;
typedef struct Val Val;
struct Val {
  Kind k;
  int64_t i;
  double f;
  char *s;              /* J_STR */
  Val **items; size_t n; /* J_ARR: items; J_OBJ: pairs keys[]/items */
  char **keys;
};

static const char *p;
static void die(const char *m) { fprintf(stderr, "parse error: %s\n", m); exit(1); }
static void skip(void) { while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++; }

static char *parse_str(void) {
  if (*p != '"') die("expected string");
  p++;
  size_t cap = 16, len = 0;
  char *s = malloc(cap);
  while (*p && *p != '"') {
    char c = *p++;
    if (c == '\\') {
      c = *p++;
      switch (c) {
        case 'n': c = '\n'; break;
        case 't': c = '\t'; break;
        case 'r': c = '\r'; break;
        case '"': c = '"'; break;
        case '\\': c = '\\'; break;
        case '/': c = '/'; break;
        default: die("bad escape");
      }
    }
    if (len + 2 > cap) { cap *= 2; s = realloc(s, cap); }
    s[len++] = c;
  }
  if (*p != '"') die("unterminated string");
  p++;
  s[len] = 0;
  return s;
}

static Val *parse_val(void) {
  skip();
  Val *v = calloc(1, sizeof *v);
  if (*p == '{') {
    p++; v->k = J_OBJ;
    size_t cap = 4;
    v->keys = malloc(cap * sizeof(char *));
    v->items = malloc(cap * sizeof(Val *));
    skip();
    if (*p == '}') { p++; return v; }
    for (;;) {
      skip();
      char *k = parse_str();
      skip();
      if (*p != ':') die("expected colon");
      p++;
      Val *it = parse_val();
      if (v->n == cap) { cap *= 2; v->keys = realloc(v->keys, cap * sizeof(char *)); v->items = realloc(v->items, cap * sizeof(Val *)); }
      v->keys[v->n] = k;
      v->items[v->n] = it;
      v->n++;
      skip();
      if (*p == ',') { p++; continue; }
      if (*p == '}') { p++; break; }
      die("expected , or }");
    }
    return v;
  }
  if (*p == '[') {
    p++; v->k = J_ARR;
    size_t cap = 8;
    v->items = malloc(cap * sizeof(Val *));
    skip();
    if (*p == ']') { p++; return v; }
    for (;;) {
      Val *it = parse_val();
      if (v->n == cap) { cap *= 2; v->items = realloc(v->items, cap * sizeof(Val *)); }
      v->items[v->n++] = it;
      skip();
      if (*p == ',') { p++; continue; }
      if (*p == ']') { p++; break; }
      die("expected , or ]");
    }
    return v;
  }
  if (*p == '"') { v->k = J_STR; v->s = parse_str(); return v; }
  /* number */
  char *end;
  int64_t iv = strtoll(p, &end, 10);
  if (end != p && *end != '.' && *end != 'e' && *end != 'E') { v->k = J_INT; v->i = iv; p = end; return v; }
  double fv = strtod(p, &end);
  if (end == p) die("expected value");
  v->k = J_FLOAT; v->f = fv; p = end;
  return v;
}

typedef struct { char *buf; size_t len, cap; } Out;
static void outc(Out *o, char c) { if (o->len + 2 > o->cap) { o->cap *= 2; o->buf = realloc(o->buf, o->cap); } o->buf[o->len++] = c; }
static void outs(Out *o, const char *s) { while (*s) outc(o, *s++); }

static void write_val(Out *o, Val *v) {
  char tmp[64];
  switch (v->k) {
    case J_INT: snprintf(tmp, sizeof tmp, "%lld", (long long)v->i); outs(o, tmp); break;
    case J_FLOAT: snprintf(tmp, sizeof tmp, "%g", v->f); outs(o, tmp); break;
    case J_STR: outc(o, '"'); outs(o, v->s); outc(o, '"'); break;
    case J_ARR:
      outc(o, '[');
      for (size_t i = 0; i < v->n; i++) { if (i) outc(o, ','); write_val(o, v->items[i]); }
      outc(o, ']');
      break;
    case J_OBJ:
      outc(o, '{');
      for (size_t i = 0; i < v->n; i++) { if (i) outc(o, ','); outc(o, '"'); outs(o, v->keys[i]); outc(o, '"'); outc(o, ':'); write_val(o, v->items[i]); }
      outc(o, '}');
      break;
  }
}

int main(int argc, char **argv) {
  size_t n = 20000;
  for (int i = 1; i < argc; i++) if (strcmp(argv[i], "quick") == 0) n = 2000;
  /* build */
  Out t = { malloc(1 << 20), 0, 1 << 20 };
  outc(&t, '[');
  for (size_t i = 0; i < n; i++) {
    if (i) outc(&t, ',');
    char tmp[128];
    snprintf(tmp, sizeof tmp, "{\"id\":%zu,\"name\":\"item%zu\",\"price\":%zu.5,\"tags\":[\"a\",\"b\",\"c\"]}", i, i % 997, i % 100);
    outs(&t, tmp);
  }
  outc(&t, ']');
  outc(&t, 0);
  /* parse */
  p = t.buf;
  Val *root = parse_val();
  /* walk */
  int64_t sum = 0;
  for (size_t i = 0; i < root->n; i++) {
    Val *obj = root->items[i];
    for (size_t k = 0; k < obj->n; k++) {
      if (strcmp(obj->keys[k], "id") == 0) sum += obj->items[k]->i;
    }
  }
  /* stringify */
  Out o = { malloc(1 << 20), 0, 1 << 20 };
  write_val(&o, root);
  printf("RESULT %lld:%zu\n", (long long)sum, o.len);
  return 0;
}

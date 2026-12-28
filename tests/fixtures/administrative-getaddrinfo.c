#define _POSIX_C_SOURCE 200809L
#include <netdb.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

/* Dedicated DNS child only. Never delegate any name to libc or a resolver. */
int getaddrinfo(const char *node, const char *service,
                const struct addrinfo *hints, struct addrinfo **result) {
  (void)service;
  (void)hints;
  (void)result;
  const char *records = getenv("ADMIN_TEST_RECORDS");
  const char *release = getenv("ADMIN_TEST_RELEASE");
  if (!node || strcmp(node, "127.1") || !records || !release)
    return EAI_FAIL;
  FILE *record = fopen(records, "a");
  if (!record) return EAI_FAIL;
  fprintf(record, "{\"pid\":%ld,\"getaddrinfo\":true}\n", (long)getpid());
  fclose(record);
  /* A finite native hold also releases orphaned children after test failure. */
  for (int i = 0; i < 500 && access(release, F_OK) != 0; i++) {
    struct timespec delay = {0, 10000000};
    nanosleep(&delay, NULL);
  }
  return EAI_FAIL;
}

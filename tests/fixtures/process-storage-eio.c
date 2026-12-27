#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

/* Loaded only into a disposable worker. The arm file is written after baseline
 * commit and binds the exact WAL device/inode; fd 4 is independent evidence. */
static int fault(int fd, const char *call, const char *kind) {
  int saved = errno;
  const char *target = getenv("STORAGE_TARGET");
  const char *arm = getenv("STORAGE_ARM");
  const char *mode = getenv("STORAGE_FAULT");
  struct stat actual, named, armed;
  if (!target || !arm || !mode || target[0] != '/' || arm[0] != '/' ||
      lstat(arm, &armed) || !S_ISREG(armed.st_mode) ||
      armed.st_uid != geteuid() || (armed.st_mode & 0777) != 0600 ||
      fstat(fd, &actual) || lstat(target, &named) || !S_ISREG(named.st_mode) ||
      actual.st_dev != named.st_dev || actual.st_ino != named.st_ino) {
    errno = saved; return 0;
  }
  FILE *input = fopen(arm, "r");
  unsigned long long dev = 0, ino = 0;
  if (!input) { errno = saved; return 0; }
  int count = fscanf(input, "%llu %llu", &dev, &ino);
  fclose(input);
  if (count != 2 || dev != (unsigned long long)actual.st_dev ||
      ino != (unsigned long long)actual.st_ino) { errno = saved; return 0; }
  int inject = strcmp(mode, kind) == 0;
  if (inject || strcmp(mode, "control") == 0) {
    char message[128];
    int n = snprintf(message, sizeof(message), "%s %s\n", inject ? "EIO" : "CONTROL", call);
    ssize_t (*real_write)(int, const void *, size_t) = dlsym(RTLD_NEXT, "write");
    if (real_write(4, message, (size_t)n) != n) _exit(91);
  }
  errno = inject ? EIO : saved;
  return inject;
}
ssize_t write(int fd, const void *buf, size_t count) {
  ssize_t (*real_call)(int, const void *, size_t) = dlsym(RTLD_NEXT, "write");
  if (fault(fd, "write", "write")) return -1;
  return real_call(fd, buf, count);
}
ssize_t pwrite(int fd, const void *buf, size_t count, off_t offset) {
  ssize_t (*real_call)(int, const void *, size_t, off_t) = dlsym(RTLD_NEXT, "pwrite");
  if (fault(fd, "pwrite", "write")) return -1;
  return real_call(fd, buf, count, offset);
}
ssize_t pwrite64(int fd, const void *buf, size_t count, off64_t offset) {
  ssize_t (*real_call)(int, const void *, size_t, off64_t) = dlsym(RTLD_NEXT, "pwrite64");
  if (fault(fd, "pwrite64", "write")) return -1;
  return real_call(fd, buf, count, offset);
}
int fsync(int fd) {
  int (*real_call)(int) = dlsym(RTLD_NEXT, "fsync");
  if (fault(fd, "fsync", "sync")) return -1;
  return real_call(fd);
}
int fdatasync(int fd) {
  int (*real_call)(int) = dlsym(RTLD_NEXT, "fdatasync");
  if (fault(fd, "fdatasync", "sync")) return -1;
  return real_call(fd);
}

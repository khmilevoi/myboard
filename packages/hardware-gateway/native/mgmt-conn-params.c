// mgmt-conn-params: pin the LE connection parameters the kernel uses for one peer.
//
// BlueZ has no D-Bus API for this, and Node cannot open AF_BLUETOOTH sockets, so the gateway runs
// this helper. It sends one MGMT_OP_LOAD_CONN_PARAM (0x0035) on the HCI control channel and waits
// for the matching Command Complete / Command Status. Needs CAP_NET_ADMIN.
//
// usage: mgmt-conn-params <hci index> <address> <public|random> <min> <max> <latency> <timeout>
// Units are the controller's: intervals x1.25 ms, latency in events, timeout x10 ms.
// Exit codes: 0 success, 1 usage, 2 socket/permission, 3 timeout, 4 MGMT status != 0 (printed).
#include <errno.h>
#include <poll.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>

#define AF_BLUETOOTH_ 31
#define BTPROTO_HCI_ 1
#define HCI_DEV_NONE_ 0xffff
#define HCI_CHANNEL_CONTROL_ 3
#define MGMT_OP_LOAD_CONN_PARAM 0x0035
#define MGMT_EV_CMD_COMPLETE 0x0001
#define MGMT_EV_CMD_STATUS 0x0002

struct sockaddr_hci_ {
  unsigned short hci_family;
  unsigned short hci_dev;
  unsigned short hci_channel;
};

static void put16(uint8_t *p, unsigned v) {
  p[0] = v & 0xff;
  p[1] = (v >> 8) & 0xff;
}

static int parse_u16(const char *s, unsigned *out) {
  char *end = NULL;
  long v = strtol(s, &end, 10);
  if (!end || *end || v < 0 || v > 0xffff) return -1;
  *out = (unsigned)v;
  return 0;
}

static int parse_addr(const char *s, uint8_t out[6]) {
  unsigned b[6];
  if (strlen(s) != 17) return -1;
  if (sscanf(s, "%2x:%2x:%2x:%2x:%2x:%2x", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) return -1;
  // bdaddr_t is little-endian: the last printed byte goes first.
  for (int i = 0; i < 6; i++) out[i] = (uint8_t)b[5 - i];
  return 0;
}

static long now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return ts.tv_sec * 1000L + ts.tv_nsec / 1000000L;
}

int main(int argc, char **argv) {
  unsigned index, min, max, latency, timeout;
  uint8_t addr[6];
  if (argc != 8 || parse_u16(argv[1], &index) || parse_addr(argv[2], addr) ||
      (strcmp(argv[3], "public") && strcmp(argv[3], "random")) || parse_u16(argv[4], &min) ||
      parse_u16(argv[5], &max) || parse_u16(argv[6], &latency) || parse_u16(argv[7], &timeout)) {
    fprintf(stderr,
            "usage: mgmt-conn-params <hci index> <address> <public|random> <min> <max> <latency> "
            "<timeout>\n");
    return 1;
  }
  uint8_t addr_type = strcmp(argv[3], "public") == 0 ? 1 : 2; // BDADDR_LE_PUBLIC / BDADDR_LE_RANDOM

  int fd = socket(AF_BLUETOOTH_, SOCK_RAW | SOCK_CLOEXEC, BTPROTO_HCI_);
  if (fd < 0) {
    fprintf(stderr, "socket: %s\n", strerror(errno));
    return 2;
  }
  struct sockaddr_hci_ sa = {AF_BLUETOOTH_, HCI_DEV_NONE_, HCI_CHANNEL_CONTROL_};
  if (bind(fd, (struct sockaddr *)&sa, sizeof sa) < 0) {
    fprintf(stderr, "bind control channel: %s\n", strerror(errno));
    return 2;
  }

  // header (opcode, index, length) + param_count + one mgmt_conn_param (addr, type, 4 x u16)
  uint8_t cmd[6 + 2 + 15];
  put16(cmd, MGMT_OP_LOAD_CONN_PARAM);
  put16(cmd + 2, index);
  put16(cmd + 4, sizeof cmd - 6);
  put16(cmd + 6, 1);
  memcpy(cmd + 8, addr, 6);
  cmd[14] = addr_type;
  put16(cmd + 15, min);
  put16(cmd + 17, max);
  put16(cmd + 19, latency);
  put16(cmd + 21, timeout);
  if (write(fd, cmd, sizeof cmd) != (ssize_t)sizeof cmd) {
    fprintf(stderr, "write: %s\n", strerror(errno));
    return 2;
  }

  // The control channel also carries unrelated events; wait for the reply to our opcode.
  long deadline = now_ms() + 3000;
  for (;;) {
    long left = deadline - now_ms();
    if (left <= 0) break;
    struct pollfd p = {fd, POLLIN, 0};
    if (poll(&p, 1, (int)left) <= 0) continue;
    uint8_t buf[512];
    ssize_t n = read(fd, buf, sizeof buf);
    if (n < 9) continue;
    unsigned ev = buf[0] | (buf[1] << 8);
    unsigned ev_index = buf[2] | (buf[3] << 8);
    unsigned op = buf[6] | (buf[7] << 8);
    if ((ev != MGMT_EV_CMD_COMPLETE && ev != MGMT_EV_CMD_STATUS) || ev_index != index ||
        op != MGMT_OP_LOAD_CONN_PARAM)
      continue;
    unsigned status = buf[8];
    close(fd);
    if (status != 0) {
      fprintf(stderr, "mgmt status 0x%02x\n", status);
      return 4;
    }
    return 0;
  }
  close(fd);
  fprintf(stderr, "no reply from the kernel\n");
  return 3;
}

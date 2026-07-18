"""Check Gateway logs for disconnection reasons."""
import paramiko
import sys

HOST = "101.33.32.79"
USER = "ubuntu"
PASSWORD = "<REDACTED>"

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())

try:
    ssh.connect(HOST, username=USER, password=PASSWORD, look_for_keys=False, timeout=15)

    # Check gateway logs
    stdin, stdout, stderr = ssh.exec_command('sudo journalctl -u adaclaude-gateway -n 40 --no-pager 2>&1')
    print("=== Gateway Logs ===")
    print(stdout.read().decode().strip())

    print("\n=== Agent Status ===")
    stdin, stdout, stderr = ssh.exec_command('curl -sS http://127.0.0.1:3000/agent/status -H "Authorization: Bearer test" 2>&1')
    print(stdout.read().decode().strip())

    # Check TCP connections
    print("\n=== TCP connections on port 3000 ===")
    stdin, stdout, stderr = ssh.exec_command('ss -tnp | grep 3000 2>&1 || netstat -tnp 2>/dev/null | grep 3000')
    print(stdout.read().decode().strip())

finally:
    ssh.close()

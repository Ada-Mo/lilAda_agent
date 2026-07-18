"""Kill server-side agent process and restart Gateway for clean state."""
import paramiko
import sys

HOST = "101.33.32.79"
USER = "ubuntu"
PASSWORD = "<REDACTED>"

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())

try:
    ssh.connect(HOST, username=USER, password=PASSWORD, look_for_keys=False, timeout=15)
    print("[OK] SSH connected")

    # Find agent processes on the server
    print("\n=== Finding agent/node processes on server ===")
    stdin, stdout, stderr = ssh.exec_command(
        'ps aux | grep -E "node.*agent|node.*server" | grep -v grep 2>&1'
    )
    ps_output = stdout.read().decode().strip()
    print(ps_output if ps_output else "(no agent processes found)")

    # Kill any server-side agent
    print("\n=== Killing server-side agent processes ===")
    stdin, stdout, stderr = ssh.exec_command(
        'sudo pkill -f "node.*agent" 2>&1; echo "KILL_DONE"'
    )
    kill_output = stdout.read().decode().strip()
    print(kill_output)

    # Restart Gateway for clean state
    print("\n=== Restarting Gateway for clean state ===")
    stdin, stdout, stderr = ssh.exec_command(
        'sudo systemctl restart adaclaude-gateway && echo "RESTART_OK"'
    )
    restart_output = stdout.read().decode().strip()
    restart_error = stderr.read().decode().strip()
    full = restart_output + restart_error
    if "RESTART_OK" not in full:
        print(f"Restart failed: {restart_error}")
    else:
        print("Gateway restarted OK")

    # Wait and check
    import time
    time.sleep(3)

    print("\n=== Gateway Status ===")
    stdin, stdout, stderr = ssh.exec_command(
        'sudo systemctl status adaclaude-gateway --no-pager -l 2>&1'
    )
    print(stdout.read().decode().strip())

    print("\n=== TCP connections check ===")
    stdin, stdout, stderr = ssh.exec_command('ss -tnp | grep 3000 2>&1')
    conns = stdout.read().decode().strip()
    if conns:
        print(f"WARNING: Connections still exist:\n{conns}")
    else:
        print("No stale connections - clean state!")

    print("\n=== Recent Gateway Logs ===")
    stdin, stdout, stderr = ssh.exec_command(
        'sudo journalctl -u adaclaude-gateway -n 15 --no-pager 2>&1'
    )
    print(stdout.read().decode().strip())

finally:
    ssh.close()

"""Deep inspection of server-side agent connections."""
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

    # Check all node processes
    print("\n=== All Node Processes ===")
    stdin, stdout, stderr = ssh.exec_command('ps aux | grep node | grep -v grep 2>&1')
    print(stdout.read().decode().strip())

    # Check all processes connecting to port 3000
    print("\n=== Processes connecting to port 3000 ===")
    stdin, stdout, stderr = ssh.exec_command('sudo ss -tnp | grep 3000 2>&1')
    print(stdout.read().decode().strip())

    # Check for any agent or scheduled tasks
    print("\n=== Systemd services with 'agent' or 'claude' ===")
    stdin, stdout, stderr = ssh.exec_command('systemctl list-units --all | grep -iE "agent|claude|ada" 2>&1')
    print(stdout.read().decode().strip())

    # Check crontab
    print("\n=== Crontab ===")
    stdin, stdout, stderr = ssh.exec_command('crontab -l 2>&1')
    print(stdout.read().decode().strip())

    # Check for PM2 or forever
    print("\n=== PM2 / Forever processes ===")
    stdin, stdout, stderr = ssh.exec_command('pm2 list 2>&1; forever list 2>&1')
    print(stdout.read().decode().strip())

    # Check what's in /opt
    print("\n=== /opt contents ===")
    stdin, stdout, stderr = ssh.exec_command('ls -la /opt/ 2>&1; ls -la /opt/adaclaude-gateway/ 2>&1')
    print(stdout.read().decode().strip())

    # Check listening ports and their processes
    print("\n=== Listening ports ===")
    stdin, stdout, stderr = ssh.exec_command('sudo ss -tlnp 2>&1')
    print(stdout.read().decode().strip())

finally:
    ssh.close()

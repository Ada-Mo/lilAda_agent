"""Deploy gateway/server.js to Ubuntu server and restart the Gateway service."""
import paramiko
import sys
import os

HOST = "101.33.32.79"
USER = "ubuntu"
PASSWORD = "<REDACTED>"
LOCAL_FILE = os.path.expanduser(
    r"C:\Users\Ada Mo\Documents\Codex\2026-07-15\node-red-listenai-aiflow-flows0714-json\AdaClaude-Gateway\gateway\server.js"
)
REMOTE_PATH = "/opt/adaclaude-gateway/server.js"
TEMP_PATH = "/tmp/server_updated.js"

def run():
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())

    try:
        ssh.connect(HOST, username=USER, password=PASSWORD, look_for_keys=False, timeout=15)
        print("[OK] SSH connected")

        # Step 1: Upload new server.js to /tmp
        sftp = ssh.open_sftp()
        print(f"[1/5] Uploading server.js → {TEMP_PATH} ...")
        sftp.put(LOCAL_FILE, TEMP_PATH)
        sftp.chmod(TEMP_PATH, 0o644)
        sftp.close()
        print("[OK] Upload complete")

        # Step 2: Convert CRLF to LF and verify syntax
        print("[2/5] Converting line endings and verifying syntax...")
        stdin, stdout, stderr = ssh.exec_command(
            f"sed -i 's/\\r$//' {TEMP_PATH} && "
            f"node --check {TEMP_PATH} 2>&1 && echo 'SYNTAX_OK' || echo 'SYNTAX_FAIL'"
        )
        check_output = stdout.read().decode().strip()
        check_error = stderr.read().decode().strip()
        full_check = check_output + "\n" + check_error
        print(f"Check output: {full_check}")
        if "SYNTAX_OK" not in full_check:
            print(f"[FAIL] Syntax check failed!")
            # Show first 10 lines to debug
            stdin2, stdout2, stderr2 = ssh.exec_command(f"head -5 {TEMP_PATH}; echo '---'; file {TEMP_PATH}")
            print(stdout2.read().decode().strip())
            sys.exit(1)
        print("[OK] Syntax check passed")

        # Step 3: Move to install dir
        print("[3/5] Installing to /opt/adaclaude-gateway/server.js ...")
        stdin, stdout, stderr = ssh.exec_command(
            f"sudo cp {TEMP_PATH} {REMOTE_PATH} && sudo chown ubuntu:ubuntu {REMOTE_PATH} && echo 'INSTALL_OK'"
        )
        install_output = stdout.read().decode().strip()
        install_error = stderr.read().decode().strip()
        full = install_output + install_error
        if "INSTALL_OK" not in full:
            print(f"[FAIL] Install failed: {install_error}")
            sys.exit(1)
        print("[OK] Installed")

        # Step 4: Restart service
        print("[4/5] Restarting adaclaude-gateway service...")
        stdin, stdout, stderr = ssh.exec_command(
            "sudo systemctl restart adaclaude-gateway 2>&1 && echo 'RESTART_OK'"
        )
        restart_output = stdout.read().decode().strip()
        restart_error = stderr.read().decode().strip()
        full = restart_output + restart_error
        if "RESTART_OK" not in full:
            print(f"[FAIL] Restart failed. stderr: {restart_error}")
            sys.exit(1)
        print("[OK] Service restarted")

        # Step 5: Check status
        import time
        time.sleep(2)
        print("[5/5] Checking service status...")
        stdin, stdout, stderr = ssh.exec_command(
            "sudo systemctl status adaclaude-gateway --no-pager -l 2>&1"
        )
        status_output = stdout.read().decode().strip()
        print(status_output)

        if "active (running)" in status_output:
            print("\n✅ Gateway deployed and running!")
            # Also test health endpoint
            stdin2, stdout2, stderr2 = ssh.exec_command("curl -sS http://127.0.0.1:3000/health 2>&1")
            health = stdout2.read().decode().strip()
            print(f"Health check: {health}")
        else:
            print("\n⚠️  Gateway may not be running. Checking logs...")
            stdin, stdout, stderr = ssh.exec_command(
                "sudo journalctl -u adaclaude-gateway -n 50 --no-pager 2>&1"
            )
            print(stdout.read().decode().strip())

    except Exception as e:
        print(f"[FAIL] {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
    finally:
        ssh.close()

if __name__ == "__main__":
    run()

# Install MyARC

This guide installs MyARC on a server your club controls: a small cloud virtual machine (VM) or a 64-bit Raspberry Pi. You type commands, but you never edit a file. Copy each command from its box, paste it, and press Enter.

The steps, in order:

1. Get a server ready: a [cloud VM](#get-a-cloud-vm-ready) or a [Raspberry Pi](#get-a-64-bit-raspberry-pi-ready).
2. [Install Docker](#install-docker).
3. [Download and start MyARC](#download-and-start-myarc).
4. [Open MyARC in your browser](#open-myarc-in-your-browser).
5. [Run the setup wizard](#run-the-setup-wizard).

Then read [Backups](#backups), [Upgrades](#upgrades) and [Where the master key lives](#where-the-master-key-lives).

In the examples, `club` is the user name on the server and `203.0.113.10` is its address. Type your own instead.

## What you need

- A computer with a terminal: Terminal on macOS or Linux, or PowerShell on Windows 10 or 11. All of them have the `ssh` command.
- About an hour.
- A server, one of these:
  - a cloud VM with Ubuntu or Debian (64-bit), 2 GB of memory or more (4 GB while you build MyARC yourself, way B below), from any provider;
  - a Raspberry Pi 4 or 5, ideally with 4 GB of memory, a 32 GB or larger microSD card or SSD, and a network cable or Wi-Fi.

These sizes are a suggestion, not a measured minimum.

## Get a cloud VM ready

1. At your cloud provider, create a VM with the newest Ubuntu LTS or Debian, 64-bit. Either amd64 (Intel or AMD) or arm64 works.
2. Add your SSH key, or set a password, as the provider's form asks.
3. In the provider's firewall, allow only SSH (port 22). **Don't open port 3000.** You reach MyARC through SSH instead (see [Open MyARC in your browser](#open-myarc-in-your-browser)). A firewall on the VM itself, such as `ufw`, doesn't protect port 3000: ports that Docker publishes bypass it.
4. From your computer, log in to the VM with the user name and address the provider shows:

   ```sh
   ssh club@203.0.113.10
   ```

Continue with [Install Docker](#install-docker).

## Get a 64-bit Raspberry Pi ready

1. On your computer, install [Raspberry Pi Imager](https://www.raspberrypi.com/software/).
2. In Imager, choose your Pi model, then **Raspberry Pi OS Lite (64-bit)**. It must be the 64-bit one; MyARC doesn't run on 32-bit.
3. In Imager's settings, before you write the card: set the host name to `myarc`, set a user name and password, set up Wi-Fi if you don't use a cable, and turn on SSH.
4. Write the card, put it in the Pi and switch it on. Give it a few minutes the first time.
5. From your computer, log in to the Pi. If `myarc.local` isn't found, use the address your router lists for the Pi.

Once MyARC runs, anyone on the same network as the Pi can open it on port 3000. Run the setup wizard as soon as MyARC starts, before anyone else can.

   ```sh
   ssh club@myarc.local
   ```

## Install Docker

Run these on the server. They use Docker's own install script, which works on Ubuntu, Debian and 64-bit Raspberry Pi OS. Docker suggests it mainly for test machines; if you prefer the longer package steps, follow [Docker's guide for Debian](https://docs.docker.com/engine/install/debian/) or [for Ubuntu](https://docs.docker.com/engine/install/ubuntu/) instead.

1. Download the script:

   ```sh
   curl -fsSL https://get.docker.com -o get-docker.sh
   ```

2. Run it. It asks for your password.

   ```sh
   sudo sh get-docker.sh
   ```

3. Let your user run Docker without `sudo`:

   ```sh
   sudo usermod -aG docker $USER
   ```

4. Log out, then log in again with the same `ssh` command as before, so the change applies:

   ```sh
   exit
   ```

5. Check that Docker and Compose work. Each prints a version number.

   ```sh
   docker --version
   ```

   ```sh
   docker compose version
   ```

## Download and start MyARC

There are two ways. **Use way B for now:** MyARC hasn't published its first release yet, so the ready-made image that way A downloads doesn't exist. Once the [releases page](https://github.com/hawkaz/MyARC/releases) lists a release, use way A.

### Way A: download the Compose file (after the first release)

1. Make a folder for MyARC and go into it:

   ```sh
   mkdir myarc
   ```

   ```sh
   cd myarc
   ```

2. Download the Compose file, which describes everything MyARC runs:

   ```sh
   curl -fsSL -O https://raw.githubusercontent.com/hawkaz/MyARC/main/docker-compose.yml
   ```

### Way B: download the source and build it (until the first release)

Building takes a few minutes on a VM and can take half an hour or more on a Raspberry Pi.

1. Install Git, if the server doesn't have it:

   ```sh
   sudo apt-get install -y git
   ```

2. Download MyARC into a folder called `myarc` and go into it:

   ```sh
   git clone https://github.com/hawkaz/MyARC.git myarc
   ```

   ```sh
   cd myarc
   ```

### Start MyARC (both ways)

In the `myarc` folder, run:

```sh
docker compose up -d --wait web worker
```

The first time, this downloads or builds MyARC, creates the database password and the master key, sets up the database and starts three parts: the web app, the worker (which runs backups and other background jobs) and the database. When the command finishes without an error, MyARC is running. It starts again by itself when the server restarts.

To see the parts and whether they are healthy:

```sh
docker compose ps
```

## Open MyARC in your browser

You reach MyARC through an SSH tunnel: your computer forwards `http://localhost:3000` to the server, over your SSH login. This keeps MyARC off the open internet while you set it up, and it is the address sign-in accepts in this version.

1. On **your computer** (not the server), open a new terminal window and run, with your server's user name and address:

   ```sh
   ssh -L 3000:localhost:3000 club@203.0.113.10
   ```

   Leave this window open while you use MyARC. For a Raspberry Pi, use `club@myarc.local`.

2. In your browser, go to `http://localhost:3000`. While the club isn't set up, MyARC sends you to the setup wizard at `http://localhost:3000/install`.

## Run the setup wizard

The first time you open MyARC, it shows the setup wizard. Anyone who opens it first creates the club, so run it straight after starting MyARC.

The wizard has five short steps: the club's name and legal form, its state and time zone, the month its fiscal year starts, the first administrator's name and email address (use your own; you will be that administrator), and a page to check your answers. Choose **Create club** to finish.

After the wizard, MyARC asks you to sign in with a code sent to your email address. **In this early version that doesn't work yet:** the code needs the club's email settings, and those can only be set after signing in. Until this is fixed, a new install is for trying the wizard. Your data is kept, so you can keep this install and sign in once an upgrade makes it possible.

## Backups

MyARC backs itself up every night at 03:00 and keeps the last 14 backups, in the `myarc-backups` volume on the server. A new install starts its nightly backups once the worker restarts after the wizard:

```sh
docker compose restart worker
```

To take a backup now:

```sh
docker compose run --rm worker backup
```

A backup on the same server doesn't survive losing the server. Copy the backups off the server regularly, in two steps.

1. On the server, in the `myarc` folder, copy the backups into a `myarc-backups` folder there:

   ```sh
   docker compose cp worker:/var/lib/myarc/backups/. ./myarc-backups
   ```

2. On **your computer**, copy that folder from the server into the folder your terminal is in. For a Raspberry Pi, use `club@myarc.local`.

   ```sh
   scp -r club@203.0.113.10:myarc/myarc-backups .
   ```

Restoring, changing the schedule and sending backups to cloud storage are in [Backups and restore](operations/backup.md).

## Upgrades

Take a backup first (see [Backups](#backups)). [Upgrading MyARC](operations/upgrade.md) explains upgrades for way A, including how to go back if one fails. With way A, upgrading is:

```sh
docker compose pull
```

```sh
docker compose up -d --wait web worker
```

With way B, download the newest source and rebuild instead. This installs the code being worked on, not a tested release, so take a backup first every time, and move to way A once there is a release.

```sh
git pull
```

```sh
docker compose up -d --build --wait web worker
```

Either way, MyARC updates its database by itself when it starts.

## Where the master key lives

On first start MyARC creates two secrets: the database password and the **master key**, which locks the passwords and API keys the club stores in MyARC. Both are files (`db-password` and `master-key`) in the `myarc-secrets` volume on the server, a place Docker keeps apart from the containers. Nothing is written to a `.env` file, and you never need to type them.

Every backup holds a copy of the master key, so a restore brings it back. That also means anyone with a backup file can read the club's stored secrets: keep backup files as private as the server.

## Keep your data safe

- The club's data lives in Docker volumes: `myarc-db`, `myarc-uploads`, `myarc-secrets` and `myarc-backups`. Stopping, restarting or upgrading MyARC keeps them.
- **Never add `-v` to `docker compose down`.** It deletes the volumes, and with them the club's data, its master key and the backups on the server.
- To stop MyARC without losing anything:

  ```sh
  docker compose stop
  ```

- To start it again:

  ```sh
  docker compose up -d --wait web worker
  ```

Something not working? Open an [issue](https://github.com/hawkaz/MyARC/issues/new/choose), and don't paste passwords, keys or member details into it.

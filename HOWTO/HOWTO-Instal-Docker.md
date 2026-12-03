# Шаг 1. Установка актуальных Docker Engine и Docker Compose

Мы ставим пакеты напрямую из официального репозитория Docker, чтобы получить свежую версию с плагином `docker compose` (через пробел, без дефиса).

**1. Удали возможные конфликтующие или устаревшие пакеты:**

bash

```
for pkg in docker.io docker-doc docker-compose podman-docker containerd runc; do sudo apt-get remove -y $pkg; done
```

Используйте код с осторожностью.

**2. Установи утилиты для работы с HTTPS-репозиториями и добавь официальный GPG-ключ Docker:**

bash

```
# Add Docker's official GPG key:
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
```

_(Примечание: если на VPS стоит **Ubuntu** вместо Debian, замени в ссылке слово `debian` на `ubuntu`)._

**3. Подключи официальный репозиторий Docker:**

bash
```
# Add the repository to Apt sources:
sudo tee /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

sudo apt-get update
```

Используйте код с осторожностью.

_(Для Ubuntu здесь также замени `debian` на `ubuntu`)._

**4. Установи Docker Engine, CLI, containerd и плагин Docker Compose:**

bash

```
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

Используйте код с осторожностью.

---

# Шаг 2. Настройка прав (запуск без `sudo`)

По умолчанию демон Docker работает от `root`. Чтобы не писать `sudo` перед каждой командой:

**1. Добавь текущего пользователя в группу `docker`:**

bash

```
sudo usermod -aG docker $USER
```

Используйте код с осторожностью.

**2. Примени изменения группы без перезагрузки сервера:**

bash

```
newgrp docker
```

Используйте код с осторожностью.

**3. Проверь установку и права:**

bash

```
docker --version
docker compose version
docker run --rm hello-world
```

Используйте код с осторожностью.

Если в консоли появилось приветствие `Hello from Docker!` без ошибок доступа — всё настроено верно.

---

# Шаг 3. Подготовка директории проекта и доступа к Git

Разместим проект в стандартной директории `/opt/aikiduck` с правами твоего пользователя.

**1. Создай директорию и передай права себе:**

bash

```
sudo mkdir -p /opt/aikiduck
sudo chown -R $USER:$USER /opt/aikiduck
cd /opt/aikiduck
```

Используйте код с осторожностью.

**2. Установи Git (если еще не установлен):**

bash

```
sudo apt-get install -y git
```

Используйте код с осторожностью.

**3. Настрой доступ к закрытому репозиторию через Deploy Key (SSH):**  
На сервере сгенерируй отдельный SSH-ключ специально для GitHub/GitLab (без парольной фразы, просто нажимай Enter):

bash

```
ssh-keygen -t ed25519 -C "aikiduck-vps" -f ~/.ssh/id_ed25519_github_rubberduck -N ""
```

Используйте код с осторожностью.

Настрой SSH-клиент сервера, чтобы он использовал этот ключ при обращении к GitHub:

bash

```
cat << 'EOF' >> ~/.ssh/config
Host github.com
    HostName github.com
    User git
    IdentityFile ~/.ssh/id_ed25519_github_rubberduck
    IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config
```

Используйте код с осторожностью.

**4. Добавь публичный ключ в настройки репозитория:**  
Выведи ключ в терминал и скопируй его:

bash

```
cat ~/.ssh/id_ed25519_github_rubberduck.pub
```

Используйте код с осторожностью.

- Зайди в свой репозиторий **Aikiduck** на GitHub → **Settings** → **Deploy keys** → **Add deploy key**.
- Вставь скопированный ключ, дай ему название (например, `aikiduck-vps`) и нажми **Add key** (галочку _Allow write access_ ставить не нужно — серверу достаточно прав на чтение кода).

**5. Проверь связь с GitHub и склонируй проект:**

bash

```
ssh -T git@github.com
```

Используйте код с осторожностью.

_(На первый вопрос о подлинности хоста ответь `yes`. Должно появиться сообщение об успешной аутентификации)._

Теперь можно клонировать репозиторий прямо в текущую папку `/opt/aikiduck`:

bash

```
git clone git@github.com:hangmeter/rubberduck.git .
```

Используйте код с осторожностью.

_(Точка в конце обязательна — она распакует файлы прямо в `/opt/aikiduck`, не создавая вложенную папку)._
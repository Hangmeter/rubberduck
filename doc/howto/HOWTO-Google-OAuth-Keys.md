# HOWTO: Получение ключей Google OAuth 2.0 для Aikiduck

Пошаговая инструкция по настройке проекта в Google Cloud Console и получению `Client ID` и `Client Secret` для авторизации пользователей на домене `https://aikiduck.ru`.

---

## Шаг 1. Создание проекта в Google Cloud

1. Откройте Google Cloud Console (`console.cloud.google.com`) и войдите в свой Google-аккаунт.
2. В верхней панели слева (рядом с логотипом Google Cloud) нажмите на выпадающий список проектов и выберите **New Project** (Новый проект).
3. Укажите название проекта: `Aikiduck`.
4. Нажмите **Create** и дождитесь создания проекта, затем выберите его в верхнем меню.

---

## Шаг 2. Настройка экрана согласия (OAuth consent screen)

На этом шаге настраивается окно запроса разрешений, которое увидят пользователи при входе через Google.

1. В левом меню (или через верхнюю строку поиска) откройте **APIs & Services** → **OAuth consent screen** *(в обновлённом интерфейсе раздел может называться **Google Auth platform** → **Branding / Audience**)*.
2. Выберите тип пользователей **External** (Внешние) и нажмите **Create**.
3. Заполните обязательные поля:
   - **App name:** `Aikiduck`
   - **User support email:** выберите ваш email из выпадающего списка.
   - **Authorized domains:** нажмите **Add domain** и впишите `aikiduck.ru` *(без `https://` и слешей)*.
   - **Developer contact information:** укажите ваш email.
4. Нажмите **Save and Continue**.
5. На этапе **Scopes** (Разрешения):
   - Нажмите **Add or Remove Scopes**.
   - Отметьте базовые права: `.../auth/userinfo.email` и `.../auth/userinfo.profile`.
   - Нажмите **Update**, затем **Save and Continue**.
6. На этапе **Test users** (Тестовые пользователи):
   - Нажмите **Add Users** и добавьте свой Gmail-адрес *(пока статус приложения `Testing`, входить смогут только указанные здесь аккаунты; после проверки работы авторизации переведём приложение в статус `Production`)*.
   - Нажмите **Save and Continue**, затем вернитесь на сводную страницу (**Back to Dashboard**).

---

## Шаг 3. Создание OAuth-ключей (Credentials)

1. В левом меню перейдите в раздел **Credentials** *(или **Clients** в разделе Google Auth platform)*.
2. Нажмите **+ Create Credentials** (или **Create Client**) → выберите **OAuth client ID**.
3. В поле **Application type** выберите **Web application**.
4. В поле **Name** укажите понятное название клиента, например: `Aikiduck Web`.
5. В блоке **Authorized JavaScript origins** нажмите **+ Add URI** и добавьте адрес:
   ```text
   https://aikiduck.ru
   ```
6. В блоке **Authorized redirect URIs** нажмите **+ Add URI** и добавьте адрес возврата:
   ```text
   https://aikiduck.ru/api/auth/google/callback
   ```
   *(Примечание: если при разработке бэкенда будет согласован другой путь эндпоинта, его можно изменить здесь в любой момент).*
7. Нажмите **Create**.

---

## Шаг 4. Сохранение ключей в проект

После создания клиента на экране появится окно с вашими учетными данными:
- **Client ID** (строка вида `1234567890-abcdefg.apps.googleusercontent.com`)
- **Client Secret** (строка вида `GOCSPX-...`)

### Дальнейшие действия:
1. Скопируйте оба значения (или скачайте JSON-файл кнопкой **Download JSON**).
2. Добавьте полученные значения в файл переменных окружения `/opt/aikiduck/.env` на VPS:
   ```env
   GOOGLE_CLIENT_ID=ваш_client_id
   GOOGLE_CLIENT_SECRET=ваш_client_secret
   GOOGLE_CALLBACK_URL=https://aikiduck.ru/api/auth/google/callback
   ```
3. Никогда не публикуйте `Client Secret` и файл `.env` в публичных или закрытых Git-репозиториях.

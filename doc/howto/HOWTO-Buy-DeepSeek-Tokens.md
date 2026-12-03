**Покупка токенов DeepSeek происходит через пополнение денежного баланса в кабинете разработчика на [platform.deepseek.com](https://platform.deepseek.com/)** — платформа работает по модели предоплаты (Pay-as-you-go), где средства списываются по факту использования входных и выходных токенов. [[1](https://api-docs.deepseek.com/quick_start/pricing/), [2](https://people-pay.ru/blog/kak-oplatit-deepseek-iz-rossii-2026)]

Карты российских банков напрямую не принимаются из-за блокировки по BIN-коду, поэтому для оплаты из России используются зарубежные платежные инструменты или посредники. [[1](https://habr.com/ru/companies/oplatym/articles/1083764/), [2](https://people-pay.ru/blog/kak-oplatit-deepseek-iz-rossii-2026)]

---

Шаг 1. Регистрация в кабинете разработчика

1. Перейди на официальную платформу API [DeepSeek Platform](https://platform.deepseek.com/) (при необходимости включи смену региона, если страница оплаты грузится нестабильно).
2. Зарегистрируйся по email или войди через аккаунт Google. [[1](https://developer.puter.com/tutorials/how-to-get-deepseek-api-key/), [2](https://vc.ru/services/2943945-kak-oplatit-deepseek-api-iz-rossii)]

---

Шаг 2. Выбор способа оплаты и пополнение баланса

Перейди в левом меню в раздел **Billing** (или **Usage / Top up**) и нажми кнопку **Top up**. Официально платформа поддерживает оплату через **банковские карты (Visa/Mastercard), PayPal, Alipay и WeChat Pay**. [[1](https://exnode.ru/community/articles/kak-oplatit-deepseek-api-iz-rossii-v-2026-godu-popolnenie-balansa-i-rabochie-sposoby), [2](https://developer.puter.com/tutorials/how-to-get-deepseek-api-key/), [3](https://vc.ru/services/3198679-oplata-deepseek-api-iz-rossii)]

Для оплаты из России подходят следующие рабочие варианты:

- **Вариант А: Зарубежная банковская карта или виртуальная карта.**
    
    - Если у тебя есть карта банка СНГ (Казахстан, Армения и др.) или зарубежная виртуальная карта (например, через сервисы вроде [Хочу Плачу!](https://hochuplachu.com/)), выбери оплату картой.
    - Укажи сумму пополнения (для старта и тестов хватит **$5–10** — благодаря низким тарифам этого хватит на миллионы токенов).
    - Введи реквизиты карты и платежный адрес (Billing Address) страны, в которой выпущена карта. [[1](https://vc.ru/services/3214061-kak-oplatit-deepseek-api-iz-rossii), [2](https://dtf.ru/howto/5389497-oplata-deepseek-api-iz-rossii), [3](https://api-docs.deepseek.com/quick_start/pricing/), [4](https://exnode.ru/community/articles/kak-oplatit-deepseek-api-iz-rossii-v-2026-godu-popolnenie-balansa-i-rabochie-sposoby), [5](https://vc.ru/services/2943945-kak-oplatit-deepseek-api-iz-rossii)]
    
- **Вариант Б: Оплата напрямую через Alipay.**
    
    - В [Alipay](https://global.alipay.com/) можно пополнить кошелек в юанях через российские банки или P2P-обменники.
    - На странице **Top up** в DeepSeek выбери способ оплаты **Alipay** и отсканируй QR-код через приложение на смартфоне. [[1](https://lab50.net/blog/%D0%BE%D0%BF%D0%BB%D0%B0%D1%82%D0%B0-deepseek-%D0%BD%D0%B0%D0%BF%D1%80%D1%8F%D0%BC%D1%83%D1%8E-%D0%B2-2026-%D0%B3%D0%BE%D0%B4%D1%83/), [2](https://exnode.ru/community/articles/kak-oplatit-deepseek-api-iz-rossii-v-2026-godu-popolnenie-balansa-i-rabochie-sposoby)]
    
- **Вариант В: Через платежных посредников.**
    
    - Сервисы вроде [Oplatym.ru](https://oplatym.ru/) или InOplata принимают рубли (через СБП или карту РФ) и выдают реквизиты разовой зарубежной карты, которые ты сам вводишь в разделе **Billing** без передачи пароля от своего аккаунта. [[1](https://habr.com/ru/companies/oplatym/articles/1083764/), [2](https://www.klerk.ru/blogs/paybeam/712876/)]
    
- **Вариант Г: Российские API-шлюзы (оплата в рублях).**
    
    - Если не хочется возиться с валютными платежами, можно использовать агрегаторы или российские облака (например, [Cloud.ru](https://cloud.ru/blog/deepseek-api)), где доступ к моделям DeepSeek оплачивается в рублях, а в коде проекта просто меняется `baseURL`. [[1](https://cloud.ru/blog/deepseek-api)]
    

---

Шаг 3. Создание API-ключа

После того как деньги отобразятся на балансе в разделе **Billing**:

1. Открой вкладку **API keys** в левом меню.
2. Нажми **Create new API key**, задай понятное имя (например, `aikiduck-prod`) и подтверди создание.
3. **Сразу скопируй ключ** и сохрани его в надежном месте (например, в `.env` файл на сервере) — платформа показывает полный ключ только один раз. [[1](https://developer.puter.com/tutorials/how-to-get-deepseek-api-key/)]

---

Полезные нюансы для проекта

- **Скидки в непиковые часы:** В период с **16:30 до 00:30 по МСК** (off-peak hours) стоимость запросов к API DeepSeek снижается вдвое от базового тарифа. [[1](https://api-docs.deepseek.com/quick_start/pricing/)]
- **Лимиты безопасности:** В разделе **Billing** или **Limits** сразу установи лимит ежемесячных трат (Usage limit), чтобы при баге в коде или бесконечном цикле запросов не списать весь баланс за пару минут.

Проверка 1. Тестовый запрос к модели (deepseek-chat)

Этот запрос отправит приветствие модели и спишет доли цента с баланса. Экспортируйте переменную окружения DEEPSEEK_API_KEY в терминале

bash
```
curl https://api.deepseek.com/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${DEEPSEEK_API_KEY}" \
  -d '{
        "model": "deepseek-flash",
        "messages": [
          {"role": "system", "content": "You are a helpful assistant."},
          {"role": "user", "content": "Hello!"}
        ],
        "thinking": {"type": "enabled"},
        "reasoning_effort": "high",
        "stream": false
      }'
```
Используйте код с осторожностью.
• Успешный результат: Вернется JSON-объект, в котором внутри блока "choices" → "message" → "content" будет ответ модели (например, "Работает.").
• Если пришла ошибка 402 Insufficient Balance: Платеж еще не зачислился на баланс (обычно занимает от 1 до 5 минут после оплаты).
• Если пришла ошибка 401 Authentication Fails: Ключ скопирован с опечаткой или недействителен.
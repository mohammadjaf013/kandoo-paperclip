# کندو GTM — نسخه‌ی یک‌دستوری (Docker)

تیم ۹ نفره‌ی فروش و بازاریابی (GTM Lead، Scout، Researcher، Writer، Editor، Scorer، Content، AI Search، Follow-up)
با Rakazo (مغز ربات‌ها) و Paperclip (پنل فارسی)، همه در یک docker compose. چیزی build نمی‌شود؛ فقط ایمیج‌ها دانلود می‌شوند.
تیم **همیشه روشن** است: هر ایجنت خودش بیدار می‌شود و بدون دستور کار می‌کند.

## پیش‌نیاز
- Docker (لینوکس: Docker Engine + compose plugin؛ ویندوز/مک: Docker Desktop). حدود ۸ گیگ رم و ۱۵ گیگ دیسک.
- در ویندوز `bash start.sh` را از Git Bash یا WSL اجرا کن (مسیرها و پایان خط‌ها خودکار درست می‌شوند).
- کلید DeepSeek (اختیاری). بدون کلید، حالت **دمو** است: جواب‌ها ساختگی‌اند و فقط برای دیدن جریان کار.

## اجرا
```sh
git clone https://github.com/mohammadjaf013/kandoo-paperclip.git
cd kandoo-paperclip/kandoo/standalone
./start.sh
```
سه سؤال می‌پرسد: آدرسی که در مرورگر باز می‌کنی (روی سرور، IP سرور)، اسم برندها (با کاما، مثل `Mayava,Plexit`) و کلید DeepSeek.
بدون سؤال هم می‌شود:
```sh
KANDOO_HOST=1.2.3.4 BRANDS="Mayava,Plexit" MODEL_API_KEY=sk-... ./start.sh
```
آخر کار آدرس پنل (پورت 3200) و رمزها را چاپ می‌کند. رمزها در `.env` همین پوشه هم هست.

## بعدش
- کلید مدل را بعداً اضافه کردی: `MODEL_API_KEY=...` را در `.env` بگذار و `docker compose up -d model`.
  مدل دیگر (OpenAI-compatible): `MODEL_URL` و `KANDOO_MODEL_ID` را هم در `.env` بگذار.
- برند جدید: به `BRANDS` در `.env` اضافه کن و دوباره `./start.sh`.
- مهارت ایجنت‌ها را عوض کردی (`../teams/gtm/skills/*.md`): دوباره `./start.sh`؛ ربات‌ها به‌روز می‌شوند.
- سرعت: `PACE=0.5` در `.env` یعنی دو برابر سریع‌تر بیدار می‌شوند، `PACE=2` نصف. `ALWAYS_ON=0` همیشه‌روشن را خاموش می‌کند. بعدش `./start.sh`.
- خاموش: `docker compose down` (داده‌ها می‌مانند). روشن: `./start.sh`.
- پاک کردن کامل: `docker compose down -v` و حذف `.env`.

## ریتم پیش‌فرض
Scout هر ۳۰ دقیقه، Lead و Follow-up هر ساعت، Content هر ۲ ساعت، Researcher هر ۳ ساعت، Writer/Editor/Scorer هر ۴ ساعت،
AI Search هر ۶ ساعت؛ به‌علاوه هر کاری که هم‌تیمی می‌سپارد فوراً شروع می‌شود. هیچ پیامی بدون تأیید تو بیرون نمی‌رود:
خروجی‌ها «منتظر تأیید» در پنل می‌مانند.

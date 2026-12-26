# Setup guide

Three apps: `backend` (API), `frontend` (customer site), `admin` (staff dashboard).

## Accounts you need (owned by the client)
- MongoDB database
- Email sending (Brevo / SMTP)
- Cloudinary (images)
- Groq / Gemini (chatbot)
- Traccar (GPS tracking)
- Hosting for the API and the two websites

## Settings
In each app folder, copy `.env.example` to `.env` and fill it in. Never commit `.env`.

Live server:
- `NODE_ENV=production`
- `FRONTEND_URL` = exact customer and admin site addresses, comma-separated. Other websites are blocked.
- `JWT_SECRET` and `ADMIN_JWT_SECRET` = two different long random values
- `TRACCAR_BASE_URL` = your Traccar server (the default is a public demo server), plus `TRACCAR_TOKEN` or username and password
- `REACT_APP_API_BASE_URL` (in `frontend` and `admin`) = the API address. Set it before building.

## Run locally
In each of the three folders:

    npm install
    npm start

The API uses port 5001. Leave `NODE_ENV` empty locally.

## First admin account
Set `ADMIN_EMAIL` in `backend/.env`, then:

    cd backend
    node scripts/seedAdmin.js

If `ADMIN_PASSWORD_HASH` is empty, the script asks for a password (it is visible as you type).
To change the password later, use "Forgot password" on the admin login page.

## Build the websites

    npm run build

## Known limits
- Live chat history is lost when the API restarts.

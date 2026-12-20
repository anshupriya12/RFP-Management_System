# AI-Powered RFP Management System
<img width="938" height="412" alt="{176D1EEE-39AE-46F7-83A5-0B23F6592481}" src="https://github.com/user-attachments/assets/0746c468-5e52-4a0a-bc4f-a4833453b924" />

An end-to-end system to automate Request for Proposal (RFP) workflows using email-based vendor communication and AI-driven analysis.
Procurement teams can send RFPs via email, collect vendor responses automatically, and analyze them in a structured, intelligent manner.

## 1. Project Setup
### a. Prerequisites

Make sure the following are installed:
- Node.js: v18+ (recommended v20)
- Package Manager: npm or pnpm
- Database: PostgreSQL (v13+)
- Redis: Required for background email processing

Email Account:
- SMTP access (for sending RFP emails)
- IMAP access (for receiving vendor replies)

AI API Key: Google Gemini API key

### b. Install Steps (Frontend & Backend) 
Locally setup Redis & BullMQ. 
For reference - `brew install redis` `brew services start redis`

Backend Setup
`cd Brfp`
`npm install`

Frontend Setup
`cd frfp`
`pnpm install`

### c. Environment Configuration (Email, DB, AI)

Create a .env file in the backend directory (do not commit it):

- PORT=3000

- DB_NAME=your_db_name
- DB_USER=your_db_user
- DB_PASSWORD=your_db_password
- DB_HOST=localhost
- DB_PORT=5432

- GEMINI_API_KEY=your_gemini_api_key

- SMTP_HOST=smtp.gmail.com
- SMTP_PORT=465
- SMTP_USER=your_email@gmail.com
- SMTP_PASS=your_email_app_password

- IMAP_HOST=imap.gmail.com
- IMAP_PORT=993
- IMAP_USER=your_email@gmail.com
- IMAP_PASS=your_email_app_password


### d. Start the email worker

`npm run worker`

### e. How to Run Everything Locally
Start Redis `redis-server` 

Start Email Worker
`cd Brfp`
`npm run worker`

Start Backend API
`cd Brfp`
`npm run dev`

Start Frontend
`cd frfp`
`pnpm dev`

Frontend: http://localhost:5173
Backend: http://localhost:3000

## 2. Tech Stack
Frontend: React, TypeScript, Vite, Tailwind CSS, Axios
Backend: Node.js, Express.js, Sequelize ORM, PostgreSQL, Redis, Nodemailer, IMAP + Mailparser

## 3. API Documentation
Procurement APIs
(i) Create RFP Template Items

POST `/procurement/template-items`
Request
`{
  "items": [
    { "question": "Pricing model?" },
    { "question": "Delivery timeline?" }
  ]
}`

Success Response
`{
  "message": "Template items saved successfully"
}`
Error Response
`{
  "error": "Invalid input"
}`

(ii) Create RFP Request

POST `/procurement/request-proposal`

Request
`{
  "title": "CRM Software RFP",
  "vendors": ["vendor@example.com"]
}`

(iii) Send RFP Email

POST `/procurement/send-email`

Request
`{
  "vendorEmail": "vendor@example.com",
  "procurementRequestId": "uuid"
}`

(iv) Vendor APIs
Create Vendor
POST `/vendor/create-vendor`

`{
  "name": "Vendor A",
  "email": "vendor@example.com"
}`

(v) Analysis APIs
Get All Procurements
GET `/analysis/get-procurements`

Get Vendor Replies for a Procurement
GET `/analysis/get-procurements/:procurementRequestId` 

## 4. Decisions & Assumptions
(i) Email-first interaction instead of vendor accounts
(ii) AI used as an assistant, not a decision maker
(iii) Template-based RFP structure
(iv) No authentication layer

 ## 5 AI Tools Usage
 (i) ChatGPT & GitHub Copilot
 (ii) Generating boilerplate Express and React code
 (iii) Improving prompt logic for AI response analysis
 (iv) Designing database models and API structure

 

# CricHeros Live Architecture

## Frontend
- HTML
- CSS
- JavaScript
- Socket.IO client

## Backend
- Node.js
- Express
- Socket.IO
- JWT authentication
- bcrypt password hashing

## Storage
- JSON file persistence

## Main modules

1. Authentication
2. Match management
3. Ball-by-ball feed
4. WebSocket updates
5. Predictions
6. Leaderboard
7. Fan chat
8. Match questions

## Data flow

Browser
   |
   v
Express REST API
   |
   v
Application data
   |
   v
Socket.IO
   |
   v
Connected fans

## Trade-offs

JSON storage is suitable only for a small demo.
Production should use PostgreSQL or MongoDB.

Multiple backend instances require shared
WebSocket infrastructure such as Redis.

Real match data requires an authorized
external cricket data API.
FROM golang:1.23-alpine AS build
WORKDIR /src/services/backend
COPY services/backend/go.mod services/backend/go.sum ./
RUN go mod download
COPY services/backend/ ./
RUN CGO_ENABLED=0 go build -o /backend ./cmd/server
FROM alpine:3.21
RUN adduser -D studio
USER studio
COPY --from=build /backend /usr/local/bin/backend
ENV AUTO_STUDIO_BACKEND_ADDR=0.0.0.0:3792
EXPOSE 3792
ENTRYPOINT ["backend"]

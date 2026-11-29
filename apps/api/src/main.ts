import 'reflect-metadata'
import { Logger, ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { NestFactory } from '@nestjs/core'
import cookieParser from 'cookie-parser'
import { AppModule } from './app.module'

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule)
  const config = app.get(ConfigService)

  // Everything lives under /api so the web dev server can proxy one prefix.
  app.setGlobalPrefix('api')
  app.use(cookieParser())

  app.useGlobalPipes(
    new ValidationPipe({
      // Drop unknown keys rather than trusting them, and reject payloads that
      // send them at all — a scene document is large and a silent extra field
      // would be easy to miss.
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  )

  // The web client is proxied through Vite in development, so requests are
  // same-origin and CORS never applies. This is here for a deployed frontend
  // on its own domain; credentials are required because auth is a cookie.
  app.enableCors({
    origin: config.get<string>('WEB_ORIGIN') ?? 'http://localhost:5178',
    credentials: true,
  })

  // Mood board uploads carry the source PDF as base64 (a 25 MB PDF is ~33 MB
  // encoded) alongside its rasters, far past the 100kb Express default.
  const express = await import('express')
  app.use(express.json({ limit: '48mb' }))

  const port = Number(config.get<string>('PORT') ?? 3000)
  await app.listen(port)
  new Logger('Bootstrap').log(`API listening on http://localhost:${port}/api`)
}

void bootstrap()

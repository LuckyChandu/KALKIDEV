import asyncio
from contextlib import asynccontextmanager, suppress
from fastapi import FastAPI, APIRouter
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List
import uuid
from datetime import datetime


ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
from lib.db import client, db, ensure_indexes


# Startup runs before the yield, shutdown after it. Add your own setup/teardown here.
@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.index_task = asyncio.create_task(ensure_indexes())  # background: a big index build must not block boot
    yield
    app.state.index_task.cancel()  # stop a build still running before its client closes
    with suppress(asyncio.CancelledError):
        await app.state.index_task
    client.close()


# Create the main app without a prefix
app = FastAPI(lifespan=lifespan)

# Create a router with the /api prefix
from fastapi import Depends  # noqa: E402
from lib.authz import capture_method  # noqa: E402

api_router = APIRouter(prefix="/api", dependencies=[Depends(capture_method)])


# Define Models
class StatusCheck(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    client_name: str
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class StatusCheckCreate(BaseModel):
    client_name: str

# Add your routes to the router instead of directly to app
@api_router.get("/")
async def root():
    return {"message": "Hello World"}

@api_router.post("/status", response_model=StatusCheck)
async def create_status_check(input: StatusCheckCreate):
    status_dict = input.model_dump()
    status_obj = StatusCheck(**status_dict)
    _ = await db.status_checks.insert_one(status_obj.model_dump())
    return status_obj

@api_router.get("/status", response_model=List[StatusCheck])
async def get_status_checks():
    status_checks = await db.status_checks.find().to_list(1000)
    return [StatusCheck(**status_check) for status_check in status_checks]

# Feature routers — each module exports an APIRouter folded into api_router (never onto app)
from routers import (  # noqa: E402
    access,
    accounting,
    approvals,
    gst,
    subcontracts,
    tasks,
    auth,
    bills,
    config,
    dashboard,
    documents,
    estimates,
    master,
    measurements,
    projects,
    purchasing,
    references,
    sor_staging,
    registers,
    reports,
)

api_router.include_router(auth.router)
api_router.include_router(projects.router)
api_router.include_router(references.router)
api_router.include_router(documents.router)
api_router.include_router(estimates.router)
api_router.include_router(measurements.router)
api_router.include_router(bills.router)
api_router.include_router(accounting.router)
api_router.include_router(registers.router)
api_router.include_router(config.router)
api_router.include_router(master.router)
api_router.include_router(reports.router)
api_router.include_router(dashboard.router)
api_router.include_router(approvals.router)
api_router.include_router(access.router)
api_router.include_router(tasks.router)
api_router.include_router(subcontracts.router)
api_router.include_router(gst.router)
api_router.include_router(sor_staging.router)
api_router.include_router(purchasing.router)

# Include the router in the main app — keep this last
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

from locust import HttpUser, TaskSet, task, between

class UserBehavior(TaskSet):
    @task
    def index_page(self):
        self.client.get("/")

    @task
    def profile_page(self):
        self.client.get("/profile")

    @task
    def settings_page(self):
        self.client.get("/settings")

class WebsiteUser(HttpUser):
    tasks = [UserBehavior]
    wait_time = between(1, 3)

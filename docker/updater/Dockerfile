FROM docker:27-cli-alpine

RUN apk add --no-cache git bash

COPY docker-update.sh /usr/local/bin/docker-update.sh
RUN chmod +x /usr/local/bin/docker-update.sh

CMD ["docker-update.sh"]
